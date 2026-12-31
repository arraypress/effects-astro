/**
 * @module @arraypress/effects-astro/liquid-metal
 *
 * A logo made of liquid chrome. At rest it is a still, polished slab of
 * metal with rounded edges, reflecting a studio that turns slowly round
 * it, so its reflections glide. Touch it and it behaves like liquid
 * metal: the pointer dents it and ripples run out from the dent; a stroke
 * through it parts it, and it flows back behind; a click splashes it, a
 * crater with a ring wave and droplets thrown out that fall and find their
 * way back in. After any of it, surface tension pulls it back into the
 * logo's exact shape, with a last small wobble.
 *
 * - The shape is a distance field (src/runtime/shape.js) over the logo's
 *   box: its bevel, and the rest the metal returns to.
 * - The surface is a wave simulation on the GPU (liquid-metal/wave.js, on
 *   height-field.js): heights and speeds over the box, a damped wave
 *   equation with a spring back to rest. The waves tilt the surface and
 *   move its outline.
 * - The droplets are worked out on the CPU (liquid-metal/beads.js).
 * - The chrome is a reflection of a studio made in the shader
 *   (liquid-metal/shaders.js): sky, horizon, floor, softboxes and a key
 *   light, with Fresnel, the metal's colour (`tint`) and a palette's tint.
 *
 * Transparent round the logo, with a soft shadow under it. The simulation
 * sleeps once the metal has settled, and only the render runs. With
 * prefers-reduced-motion it draws one still frame; without float render
 * targets it is the still, turning chrome with nothing to push. Without
 * WebGPU it removes its canvas.
 */

import { createStage } from './stage.js';
import { gpuBytes } from './texture.js';
import { frameNow, track } from './loop.js';
import { watchColors } from './mount.js';
import { pickColors } from './palettes.js';
import { createHeightField } from './height-field.js';
import { RENDER, RENDER_UNIFORMS, STEP } from './liquid-metal/shaders.js';
import { createField } from './liquid-metal/field.js';
import { metalTouch, MAX_BEADS } from './liquid-metal/touch.js';
import { metalLayout, metalShape, sameShape } from './liquid-metal/layout.js';
import { fieldSampler, packBeads } from './liquid-metal/beads.js';
import { metalColor, studioTints } from './liquid-metal/look.js';
import { isMobileGpu } from './device.js';

export { logoBox } from './liquid-metal/layout.js';

/**
 * @typedef {object} LiquidMetalConfig
 * @property {string} [text] A word to make of metal.
 * @property {string} [font] Its CSS font, without the size (default: the page's, bold).
 * @property {string} [src] An image (an SVG logo) to make of metal instead.
 * @property {{ x: number, y: number, width: number, height: number }} [area]
 *   Where the logo sits, each 0–1 from the top left (default: the right half).
 * @property {number} [size=1] How much of its area the logo fills: 1 fits it, less shrinks it about the area's middle.
 * @property {string} [tint='chrome'] The metal: `chrome`, `gold`, `rose-gold`, `copper`, `black-chrome`, or a CSS hex colour.
 * @property {string[]} [colors] The studio's colours, reflected in the metal: the sky, the horizon, the floor (default a neutral studio).
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`: it tints the studio.
 * @property {number} [bevel=1] How wide its rounded edges are.
 * @property {number} [viscosity=1] How thick the metal is: more settles sooner, with smaller ripples.
 * @property {number} [tension=1] How hard it pulls back into shape: more reforms sooner, with a quicker wobble.
 * @property {number} [ripple=1] How hard the pointer pushes into it.
 * @property {boolean} [interactive=true] Whether it reacts to the pointer at all.
 * @property {number} [shadow=1] The soft shadow under it; 0 for none.
 */

/** Simulation cells along the box's longer side. */
const CELLS = 256;
const CELLS_MOBILE = 160;
/** How fast the studio turns, radians a second. */
const SPIN = 0.05;
/** The turn a still frame is taken at: a softbox lies across the face. */
const STILL_SPIN = 0.35;

/**
 * How fine the surface is simulated here.
 *
 * @returns {number} Cells along the box's longer side: fewer on phones.
 */
const metalCells = () => (isMobileGpu() ? CELLS_MOBILE : CELLS);

/**
 * How the surface moves for the settings.
 *
 * @param {LiquidMetalConfig} config The settings: its viscosity and tension.
 * @returns {import('./height-field.js').WaveMotion} The motion, per step.
 */
function metalMotion(config) {
	const viscosity = config.viscosity ?? 1;
	return {
		speed: 0.3,
		spring: 0.0045 * (config.tension ?? 1),
		keep: 1 - 0.01 * viscosity,
		viscosity: Math.min(0.2, 0.05 * viscosity),
	};
}

/**
 * Starts liquid metal on an element: a transparent canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {LiquidMetalConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function liquidMetal(el, config) {
	let tints = studioTints(pickColors(config, []));
	const motion = metalMotion(config);
	const touch = metalTouch(el, config.ripple ?? 1);
	const start = frameNow();
	const packed = new Float32Array(MAX_BEADS * 4);
	/** @type {import('./liquid-metal/field.js').Field} */
	let field;
	/** The surface's waves; null for metal nobody can touch. */
	/** @type {import('./height-field.js').HeightField | null} */
	let wave = null;
	/** The layout the shape was last drawn for; null for none yet on this device. */
	/** @type {import('./liquid-metal/layout.js').MetalLayout | null} */
	let drawn = null;

	const { stage, stop } = createStage(el, {
		shader: RENDER,
		uniforms: RENDER_UNIFORMS,
		textures: { sdf: 'linear', state: 'linear' },
		alpha: true,
		async setup({ gpu, set, bind, keep, still }) {
			const touchable = config.interactive !== false && !still;
			field = keep(await createField(gpu));
			const edge = { spread: 'f32', bevel: 'f32', bulge: 'f32' };
			wave = touchable ? keep(await createHeightField(gpu, { code: STEP, uniforms: edge, textures: { sdf: 'linear' } })) : null;
			drawn = null;
			set({ metal: metalColor(config.tint), shadow: config.shadow ?? 1 });
			if (!wave) bind({ state: keep(gpuBytes(gpu)).view });
			const deafen = wave && touch.listen();
			return () => {
				deafen?.();
				drawn = null;
			};
		},
		resize({ set, bind, canvas, still }) {
			const layout = metalLayout(config, canvas);
			const { box, centre, lens, bevel, spread, bulge } = layout;
			touch.place(box);
			set({ box: [box.x, box.y, box.w, box.h], aspect: box.aspect, px: 1 / box.px, centre, lens });
			if (sameShape(drawn, layout)) return;
			// until its first shape is there, the field is empty: nothing is drawn
			if (!drawn) {
				set({ spread, bevel, bulge });
				bind({ sdf: field.view() });
			}
			drawn = layout;
			wave?.resize(metalCells(), box.aspect);
			touch.rest();
			track(
				metalShape(config, layout)
					.then((sdf) => {
						// a slow shape drawn for an old layout is dropped
						if (drawn !== layout) return;
						const { width, height } = layout.field;
						field.upload(sdf, width, height);
						touch.shape(fieldSampler(sdf, width, height, spread, box.aspect));
						for (const pass of [{ set, bind }, wave]) {
							pass?.set({ spread, bevel, bulge });
							pass?.bind({ sdf: field.view() });
						}
						if (still) stage?.redraw();
					})
					.catch((error) => console.warn('[effects-astro]', error)),
			);
		},
		update({ encoder, canvas }, now, dt) {
			if (!wave || dt <= 0) return;
			const { steps, count, settled } = touch.frame(canvas, now, dt);
			if (settled) wave.clear(encoder);
			for (let i = 0; i < steps; i++) wave.step(encoder, motion, touch.pushes, i === 0 ? count : 0);
		},
		frame({ set, bind, still }, now) {
			if (wave) bind({ state: wave.view() });
			const [sky, band, ground] = tints;
			set({
				waves: wave !== null && touch.awake(),
				spin: still ? STILL_SPIN : ((now - start) / 1000) * SPIN,
				sky,
				band,
				ground,
				beadCount: packBeads(touch.beads(), packed),
				beads: packed,
			});
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		tints = studioTints(next.colors);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
