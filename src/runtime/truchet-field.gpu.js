/**
 * @module @arraypress/effects-astro/truchet-field.gpu
 *
 * A field of Truchet tiles, drawn with WebGPU: the shader and what feeds it.
 * The settings' defaults, the tiling in plain JavaScript and the still are in
 * ./truchet-field.js.
 */

import { createGpuStage } from './gpu-stage.js';
import { TRUCHET_DEFAULTS, truchetColors } from './truchet-field.js';
import { WGSL_GRADIENT_NOISE, WGSL_HASH33, WGSL_OKLAB, WGSL_QUIET } from './wgsl.js';
import { parseColor, toOklab } from './color.js';
import { quietUniform } from './glsl.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

export { truchetStill } from './truchet-field.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	/** The element, CSS px. */
	size: 'vec2f',
	/** A tile's side, canvas px. */
	tile: 'f32',
	/** Seconds, at the effect's speed. */
	time: 'f32',
	/** The lines' width at their brightest, a share of the tile. */
	width: 'f32',
	/** How thin they get where the noise is low, a share of `width`. */
	thin: 'f32',
	/** 1 to shade each line like a rounded tube, 0 for flat. */
	tube: 'f32',
	/** Seconds between one tile's turns, on average. */
	period: 'f32',
	/** How long a turn takes, seconds. */
	turn: 'f32',
	/** The brightness noise's features across the width. */
	scale: 'f32',
	/** How fast the bright patches pan, features a second. */
	drift: 'vec2f',
	/** Which random tiling. */
	seed: 'f32',
	/** The lines' dim colour, Oklab. */
	dim: 'vec3f',
	/** Their bright one, Oklab. */
	bright: 'vec3f',
	/** The ground behind the lines, sRGB and its opacity; all 0 for none. */
	bg: 'vec4f',
	/** The quiet area, as `quietUniform` gives it. */
	quiet: 'vec4f',
};

/** The shader: the tile under a pixel, its arcs turned mid-turn, and the nearest one's line. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_QUIET}
${WGSL_HASH33}
${WGSL_GRADIENT_NOISE}

// A tile's way now (0 or 1) and how far through a quarter turn it is (0–1): its clock runs at its own rate and phase,
// and each tick picks a way from the hash of the tile and the tick.
fn tileState(cell: vec2f, t: f32) -> vec2f {
	let h = hash33(vec3f(cell, u.seed));
	let clock = t / (u.period * (0.6 + 0.8 * h.x)) + h.y * 7.0;
	let tick = floor(clock);
	let now = step(0.5, hash33(vec3f(cell + tick * 0.618, u.seed + 1.0)).x);
	let before = step(0.5, hash33(vec3f(cell + (tick - 1.0) * 0.618, u.seed + 1.0)).x);
	let into = (clock - tick) * u.period * (0.6 + 0.8 * h.x) / max(u.turn, 0.001);
	let turning = (1.0 - step(1.0, into)) * abs(now - before);
	return vec2f(mix(now, before, turning), turning * into);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let px = pos.xy;
	let cell = floor(px / u.tile);
	var l = px / u.tile - cell - 0.5;
	let st = tileState(cell, u.time);
	// Mid-turn, the old way turned by the eased share of a quarter.
	let e = st.y * st.y * (3.0 - 2.0 * st.y) * 1.5707963;
	l = mat2x2f(cos(e), sin(e), -sin(e), cos(e)) * l;
	let k = select(vec2f(1.0, 1.0), vec2f(1.0, -1.0), st.x > 0.5);
	let d = min(abs(length(l - 0.5 * k) - 0.5), abs(length(l + 0.5 * k) - 0.5));

	let c = (cell + 0.5) * u.tile / u.res.x;
	let tone = smoothstep(0.32, 0.72, gnoise(c * u.scale + vec2f(u.seed * 3.1, u.seed * 1.7) + u.drift * u.time));
	let q = vec2f(c.x - 0.5, 0.5 * u.size.y / u.size.x - c.y) * u.size.x / u.size.y;
	let open = mix(1.0 - u.quiet.w, 1.0, quietOpen(q, u.quiet));
	let half_ = 0.5 * u.width * mix(u.thin, 1.0, tone) * open;
	let aa = 1.0 / u.tile;
	let lit = (1.0 - smoothstep(half_ - aa, half_ + aa, d)) * step(0.004, half_);
	let across = clamp(d / max(half_, 0.001), 0.0, 1.0);
	let shade = mix(1.0, 0.35 + 0.65 * sqrt(1.0 - across * across), u.tube);
	let col = fromOklab(mix(u.dim, u.bright, tone * open)) * shade;
	return vec4f(col * lit + u.bg.rgb * u.bg.a * (1.0 - lit), lit + u.bg.a * (1.0 - lit));
}
`;

/**
 * Starts the field on an element: a canvas inside it (its first), at the
 * stage's capped pixel ratio.
 *
 * @param {HTMLElement} el The element.
 * @param {import('./truchet-field.js').TruchetFieldConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function truchetField(el, config) {
	const o = { ...TRUCHET_DEFAULTS, ...config };
	const speed = config.speed ?? 1;
	/** A CSS colour in Oklab. */
	const lab = (/** @type {string} */ c) => toOklab(parseColor(c));
	let [dim, bright] = truchetColors(config).map(lab);
	const start = frameNow();

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		still: speed <= 0,
		setup({ set }) {
			set({
				width: o.width,
				thin: o.thin,
				tube: o.tube,
				period: Math.max(0.1, o.period),
				turn: o.turn,
				scale: o.scale,
				drift: o.drift,
				seed: o.seed,
				bg: config.background ? [...parseColor(config.background), 1] : [0, 0, 0, 0],
			});
		},
		resize({ set, ratio }) {
			const w = Math.max(1, el.clientWidth);
			const h = Math.max(1, el.clientHeight);
			set({ size: [w, h], tile: Math.max(4, o.tile) * ratio, quiet: quietUniform(config.quiet, w / h) });
		},
		frame({ set }, now) {
			set({ time: ((now - start) / 1000) * Math.max(0, speed), dim, bright });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		[dim, bright] = truchetColors({ colors: next.colors }).map(lab);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
