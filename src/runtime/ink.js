/**
 * @module @arraypress/effects-astro/ink
 *
 * Ink in water, over whatever is behind it: the fluid of ./fluid.js drawn
 * on a transparent canvas. The pointer stirs it and trails ink, a click
 * drops a bloom that bursts open and curls; where there is no ink the
 * canvas is clear, so it lays over a hero, a card or an image.
 *
 * The colours change by setting the element's `data-colors` attribute to
 * JSON `{ "colors": [hex, …] }` (see `setColors` in the package index).
 *
 * Needs WebGL 2; without it (and with prefers-reduced-motion) the canvas
 * is removed and nothing is drawn.
 */

import { createStage } from './stage.js';
import { parseColor } from './color.js';
import { prefersReducedMotion } from './device.js';
import { watchColors } from './mount.js';
import { createFluid, stir } from './fluid.js';
import { PALETTES, pickColors } from './palettes.js';

/**
 * @typedef {object} InkConfig
 * @property {string[]} [colors] The ink's colours, as CSS hex, looped through as it is laid (default the palette's, or Peacock's).
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`.
 * @property {number} [trail=0.35] How much ink a stroke leaves, 0 for none (strokes still push).
 * @property {boolean} [drops=true] Whether a click or tap drops a bloom of ink.
 * @property {number} [force=1] How hard the pointer pushes.
 * @property {number} [curl=28] Swirl kept alive between strokes.
 * @property {number} [fade=0.55] How fast the ink fades, per second.
 * @property {number} [diffusion=0.35] How much the ink spreads and softens as it moves, 0–1.
 * @property {number} [radius=1] The size of a stroke's splats and of a drop, 1 as standard.
 * @property {number} [momentum=0.25] How fast the motion dies away, per second (lower flows on longer).
 * @property {number} [opacity=1] The ink's strongest cover, 0–1.
 * @property {number} [idle=0] Seconds between drops of ink on their own, so it moves before anyone touches it; 0 for none. They wait while the ink is off screen or the tab is hidden.
 * @property {boolean} [dark=false] Ink for a light ground: the colours given are laid dark on light (a pale dye, turned over as it's shown), since the ink's cover follows the dye's brightness and dark dye would barely show.
 * @property {string} [ignore] Clicks on these are theirs, not the ink's (default: links, buttons, form fields, `[data-effect-ignore]`).
 */

/** Shows the ink: its colour at full strength, as opaque as there is ink. */
const SHOW = `
precision highp float;
uniform vec2 uRes;
uniform sampler2D uDye;
uniform float uOpacity;
uniform float uDark;
void main() {
	vec3 dye = texture2D(uDye, gl_FragCoord.xy / uRes).rgb;
	float ink = max(dye.r, max(dye.g, dye.b));
	float cover = (1.0 - exp(-ink * 2.5)) * uOpacity;
	vec3 colour = dye / max(ink, 1e-4);
	// dark ink: the dye was laid as the colour's opposite; turn it back
	colour = mix(colour, 1.0 - colour, uDark);
	// Premultiplied, as the canvas composites.
	gl_FragColor = vec4(colour * cover, cover);
}
`;

/** How long after it starts the first drop of its own falls, seconds. */
const FIRST_DROP = 0.4;

/**
 * Colours as the ink's dye: themselves, or for dark ink their opposites
 * (turned back when shown), as the ink's cover follows the dye's brightness.
 *
 * @param {string[]} colors CSS hex colours.
 * @param {boolean} dark Whether the ink is dark.
 * @returns {import('./color.js').Rgb[]} The dyes.
 */
export function inkDyes(colors, dark) {
	return colors.map(parseColor).map((c) => (dark ? /** @type {import('./color.js').Rgb} */ (c.map((v) => 1 - v)) : c));
}

/**
 * The settings the ink runs with: its dyes, the fluid's character, and how
 * it is stirred.
 *
 * @param {InkConfig} config The config.
 * @returns {{ dark: boolean, opacity: number, idle: number, fluid: import('./fluid.js').FluidOptions, stir: import('./fluid.js').StirOptions }}
 *   Whether it is dark ink, its strongest cover, the seconds between drops of its own (0 for none), and what
 *   `createFluid` and `stir` take.
 */
export function inkSettings(config) {
	const dark = config.dark === true;
	return {
		dark,
		opacity: config.opacity ?? 1,
		idle: Math.max(0, config.idle ?? 0),
		fluid: { curl: config.curl, inkFade: config.fade, diffusion: config.diffusion ?? 0.35, velocityFade: config.momentum },
		stir: {
			colors: inkDyes(pickColors(config, [...PALETTES.Peacock.colors]), dark),
			trail: config.trail ?? 0.35,
			drops: config.drops,
			force: config.force,
			radius: config.radius,
			ignore: config.ignore,
		},
	};
}

/**
 * The drops that fall on their own, so the ink moves before anyone touches
 * it: the first soon after it starts, then one every `idle` seconds. It is
 * counted in frames run, so it waits while the loop is paused (off screen,
 * tab hidden).
 *
 * @param {number} idle Seconds between drops; 0 for none.
 * @param {(x: number, y: number) => void} drop Drops ink at a point, 0–1 across and up.
 * @returns {(dt: number) => void} Call it each frame with the seconds since the last.
 */
export function idleDrops(idle, drop) {
	let until = Math.min(idle, FIRST_DROP);
	return (dt) => {
		if (!(idle > 0 && dt > 0 && (until -= dt) <= 0)) return;
		until = idle;
		drop(0.15 + Math.random() * 0.7, 0.15 + Math.random() * 0.7);
	};
}

/**
 * Starts ink on an element: a transparent canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {InkConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function ink(el, config) {
	// Ink is motion or nothing: with reduced motion there is nothing to show.
	if (prefersReducedMotion()) {
		el.querySelector('canvas')?.remove();
		return () => {};
	}
	/** @type {import('./fluid.js').Fluid | null} */
	let fluid = null;
	/** @type {ReturnType<typeof stir> | null} */
	let stirrer = null;
	const o = inkSettings(config);
	const drip = idleDrops(o.idle, (x, y) => stirrer?.bloom(x, y));

	const { stage, stop } = createStage(el, {
		fragment: SHOW,
		scale: 0.5,
		webgl1: false,
		setup({ gl, uniform, program }) {
			fluid = gl instanceof WebGL2RenderingContext ? createFluid(gl, o.fluid) : null;
			if (!fluid) return false;
			gl.useProgram(program);
			gl.uniform1i(uniform('uDye'), 3);
			gl.uniform1f(uniform('uOpacity'), o.opacity);
			gl.uniform1f(uniform('uDark'), o.dark ? 1 : 0);
			const s = stir(fluid, el, o.stir);
			stirrer = s;
			return () => s.destroy();
		},
		resize({ canvas }) {
			fluid?.resize(canvas.width / canvas.height);
		},
		update(_stage, _now, dt) {
			stirrer?.update(dt);
			drip(dt);
			if (dt > 0) fluid?.step(dt);
			fluid?.bind(3, 4);
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => stirrer?.setColors(inkDyes(next.colors, o.dark)));
	return () => {
		stop();
		unwatch();
	};
}
