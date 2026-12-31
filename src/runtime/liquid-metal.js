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
 * WebGL it removes its canvas.
 */

import { createStage } from './stage.js';
import { isMobileGpu } from './device.js';
import { watchColors } from './mount.js';
import { pickColors } from './palettes.js';
import { RENDER } from './liquid-metal/shaders.js';
import { metalTouch, MAX_BEADS } from './liquid-metal/touch.js';
import { metalLayout, metalShape, sameShape } from './liquid-metal/layout.js';
import { createWave } from './liquid-metal/wave.js';
import { createField } from './liquid-metal/field.js';
import { fieldSampler, packBeads } from './liquid-metal/beads.js';
import { metalColor, studioTints } from './liquid-metal/look.js';
import { frameNow } from './loop.js';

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
export const SPIN = 0.05;
/** The turn a still frame is taken at: a softbox lies across the face. */
export const STILL_SPIN = 0.35;

/**
 * How fine the surface is simulated here.
 *
 * @returns {number} Cells along the box's longer side: fewer on phones.
 */
export const metalCells = () => (isMobileGpu() ? CELLS_MOBILE : CELLS);

/**
 * How the surface moves for the settings.
 *
 * @param {LiquidMetalConfig} config The settings: its viscosity and tension.
 * @returns {import('./height-field.js').WaveMotion} The motion, per step.
 */
export function metalMotion(config) {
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
	/** @type {import('./liquid-metal/wave.js').Wave | null} */
	let wave = null;
	/** @type {import('./liquid-metal/field.js').Field | null} */
	let field = null;
	const packed = new Float32Array(MAX_BEADS * 4);
	/** The layout the shape was last drawn for. */
	/** @type {import('./liquid-metal/layout.js').MetalLayout | null} */
	let drawn = null;

	const { stage, stop } = createStage(el, {
		fragment: RENDER,
		alpha: true,
		setup({ gl, uniform, still }) {
			field = createField(gl);
			// A flat surface, for when there is no simulation.
			const flat = gl.createTexture();
			gl.activeTexture(gl.TEXTURE2);
			gl.bindTexture(gl.TEXTURE_2D, flat);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));

			gl.uniform1i(uniform('uSdf'), 1);
			gl.uniform1i(uniform('uState'), 2);
			gl.uniform1f(uniform('uSpread'), 0.1);
			gl.uniform3fv(uniform('uMetal'), metalColor(config.tint));
			gl.uniform1f(uniform('uShadow'), config.shadow ?? 1);
			gl.uniform1f(uniform('uWave'), 0.5);

			const interactive = config.interactive !== false && !still;
			if (interactive) {
				wave = createWave(gl);
			}
			const deafen = wave && touch.listen();
			return () => {
				deafen?.();
				wave?.dispose();
				wave = null;
				field?.dispose();
				gl.deleteTexture(flat);
			};
		},
		resize({ gl, uniform, canvas, program }) {
			const layout = metalLayout(config, canvas);
			const { box, centre, lens, bevel, spread, bulge } = layout;
			touch.place(box);
			gl.uniform4f(uniform('uBox'), box.x, box.y, box.w, box.h);
			gl.uniform1f(uniform('uAspect'), box.aspect);
			gl.uniform1f(uniform('uPx'), 1 / box.px);
			gl.uniform2f(uniform('uCentre'), centre[0], centre[1]);
			gl.uniform1f(uniform('uLens'), lens);
			if (sameShape(drawn, layout)) return;
			drawn = layout;
			wave?.resize(metalCells(), box.aspect);
			touch.rest();
			metalShape(config, layout)
				.then((sdf) => {
					// a slow shape drawn for an old layout is dropped
					if (drawn !== layout) return;
					const { width, height } = layout.field;
					field?.upload(sdf, width, height);
					touch.shape(fieldSampler(sdf, width, height, spread, box.aspect));
					wave?.shape({ spread, bevel, bulge });
					gl.useProgram(program);
					gl.uniform2f(uniform('uSdfTexel'), 1 / width, 1 / height);
					gl.uniform1f(uniform('uSpread'), spread);
					gl.uniform1f(uniform('uBevel'), bevel);
					gl.uniform1f(uniform('uBulge'), bulge);
					if (stage?.still) stage.redraw();
				})
				.catch((error) => console.warn('[effects-astro]', error));
		},
		update({ canvas }, now, dt) {
			if (!wave) return;
			const { steps, count, settled } = touch.frame(canvas, now, dt || 1 / 60);
			if (settled) wave.clear();
			for (let i = 0; i < steps; i++) wave.step(motion, touch.pushes, i === 0 ? count : 0);
		},
		uniforms({ gl, uniform, still }, now) {
			const awake = touch.awake();
			gl.activeTexture(gl.TEXTURE2);
			if (wave && awake) gl.bindTexture(gl.TEXTURE_2D, wave.texture());
			gl.uniform1f(uniform('uWaves'), wave && awake ? 1 : 0);
			if (wave) gl.uniform2fv(uniform('uStateTexel'), wave.texel());
			gl.uniform1f(uniform('uSpin'), still ? STILL_SPIN : ((now - start) / 1000) * SPIN);
			gl.uniform3fv(uniform('uSky'), tints[0]);
			gl.uniform3fv(uniform('uBand'), tints[1]);
			gl.uniform3fv(uniform('uFloor'), tints[2]);
			const count = packBeads(touch.beads(), packed);
			gl.uniform1i(uniform('uBeadCount'), count);
			if (count) gl.uniform4fv(uniform('uBeads'), packed);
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
