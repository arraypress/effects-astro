/**
 * @module @arraypress/effects-astro/pixel-horizon.gpu
 *
 * A flat colour breaking up into square blocks, drawn with WebGPU: the shader
 * and what feeds it. The settings, the blocks in plain JavaScript and the still
 * are in ./pixel-horizon.js.
 */

import { createGpuStage } from './gpu-stage.js';
import { horizonSettings, horizonColors } from './pixel-horizon.js';
import { dotCanvas } from './dot-canvas.js';
import { WGSL_GRADIENT_NOISE, WGSL_HASH33, WGSL_OKLAB, WGSL_QUIET } from './wgsl.js';
import { parseColor, toOklab } from './color.js';
import { quietUniform } from './glsl.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

export { horizonStill } from './pixel-horizon.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	/** The element in blocks, which may end part of the way through one. */
	size: 'vec2f',
	/** Seconds, at the effect's speed. */
	time: 'f32',
	/** Which side the colour fills from, its place in HORIZON_SIDES. */
	side: 'f32',
	/** Where the frontier's middle sits, a share of the way across. */
	level: 'f32',
	/** How deep the broken band is, a share of the way across. */
	spread: 'f32',
	/** How far the frontier swings, a share of the way across. */
	sway: 'f32',
	/** How far it wanders along its length, a share of the way across. */
	wander: 'f32',
	/** How often a block in the band rolls again, times a second. */
	rate: 'f32',
	/** Which random blocks. */
	seed: 'f32',
	/** The solid colour, Oklab. */
	fill: 'vec3f',
	/** The colour the blocks fade to at the frontier, Oklab. */
	edge: 'vec3f',
	/** The ground behind the blocks, sRGB and its opacity; all 0 for none. */
	bg: 'vec4f',
	/** The quiet area, as `quietUniform` gives it. */
	quiet: 'vec4f',
};

/** The shader, run once a block: its chance by where it is, and its roll. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_QUIET}
${WGSL_HASH33}
${WGSL_GRADIENT_NOISE}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// One pixel a block, counted from the top left.
	let cell = floor(pos.xy);
	let f = (cell + 0.5) / u.size;
	// across: 0 at the side the colour fills from, 1 at the far one; along: 0–1 down the frontier.
	let across = select(select(select(1.0 - f.x, f.y, u.side < 2.5), f.x, u.side < 1.5), 1.0 - f.y, u.side < 0.5);
	let along = select(f.y, f.x, u.side < 0.5 || (u.side > 1.5 && u.side < 2.5));
	let t = u.time;
	let front = u.level + u.sway * sin(6.2831853 * t * 0.05 + u.seed) + u.wander * (gnoise(vec2f(along * 2.5 + u.seed, t * 0.08)) - 0.5) * 2.0;
	let chance = clamp((front + 0.5 * u.spread - across) / max(u.spread, 0.001), 0.0, 1.0);

	let h = hash33(vec3f(cell, u.seed));
	let tick = floor(t * u.rate * (0.6 + 0.8 * h.x) + h.y * 11.0);
	let roll = hash33(vec3f(cell + tick * 0.618, u.seed + 2.0)).x;
	var lit = step(roll, chance) * step(0.001, chance);

	let q = vec2f(f.x - 0.5, 0.5 - f.y) * vec2f(u.size.x / u.size.y, 1.0);
	lit *= step(0.5, mix(1.0 - u.quiet.w, 1.0, quietOpen(q, u.quiet)));

	let col = fromOklab(mix(u.edge, u.fill, smoothstep(0.0, 1.0, chance)));
	return vec4f(col * lit + u.bg.rgb * u.bg.a * (1.0 - lit), lit + u.bg.a * (1.0 - lit));
}
`;

/**
 * Starts the horizon on an element: a canvas inside it (its first), one
 * pixel a block, scaled up to cover it with square pixels.
 *
 * @param {HTMLElement} el The element.
 * @param {import('./pixel-horizon.js').PixelHorizonConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function pixelHorizon(el, config) {
	const o = horizonSettings(config);
	const speed = config.speed ?? 1;
	/** A CSS colour in Oklab. */
	const lab = (/** @type {string} */ c) => toOklab(parseColor(c));
	let [fill, edge] = horizonColors(config).map(lab);
	const blocks = dotCanvas(el, Math.max(1, o.block));
	const start = frameNow();
	const canvas = el.querySelector('canvas');

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		still: speed <= 0,
		// One pixel a block already: never lower it further.
		adaptive: false,
		scale: blocks.scale,
		setup({ set }) {
			set({
				side: o.sideIndex,
				level: o.level,
				spread: o.spread,
				sway: o.sway,
				wander: o.wander,
				rate: o.rate,
				seed: o.seed,
				bg: config.background ? [...parseColor(config.background), 1] : [0, 0, 0, 0],
			});
		},
		resize(run) {
			const [w, h] = blocks.fit(run);
			run.set({ size: [w, h], quiet: quietUniform(config.quiet, w / h) });
		},
		frame({ set }, now) {
			set({ time: ((now - start) / 1000) * Math.max(0, speed), fill, edge });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		[fill, edge] = horizonColors({ colors: next.colors }).map(lab);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
		blocks.clear(canvas);
	};
}
