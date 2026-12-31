/**
 * @module @arraypress/effects-astro/dither-gradient.gpu
 *
 * A soft gradient made only of dots, drawn with WebGPU: the shader and what
 * feeds it. The settings, the shapes in plain JavaScript and the still are in
 * ./dither-gradient.js.
 */

import { createGpuStage } from './gpu-stage.js';
import { GRADIENT_DEFAULTS, gradientRamp, gradientSettings } from './dither-gradient.js';
import { WGSL_BAYER, WGSL_GRADIENT_NOISE, WGSL_HASH33, WGSL_OKLAB, WGSL_QUIET } from './wgsl.js';
import { parseColor, toOklab } from './color.js';
import { quietUniform } from './glsl.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

export { gradientStill } from './dither-gradient.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	/** The element in dots. */
	size: 'vec2f',
	/** The dots' grid, canvas px. */
	pitch: 'f32',
	/** Seconds, at the effect's speed. */
	time: 'f32',
	/** 0 for an ordered dither, 1 for halftone. */
	mode: 'f32',
	/** Share of its cell a full dot covers. */
	fill: 'f32',
	/** Colour bands from dim to bright; 0 blends smoothly. */
	steps: 'f32',
	/** The dim colour, Oklab. */
	low: 'vec3f',
	/** The middle one, Oklab. */
	mid: 'vec3f',
	/** The bright one, Oklab. */
	high: 'vec3f',
	/** The ground behind the dots, sRGB and its opacity; all 0 for none. */
	bg: 'vec4f',
	/** The quiet area, as `quietUniform` gives it. */
	quiet: 'vec4f',
	/** The shape, its place in GRADIENT_SHAPES. */
	shape: 'f32',
	/** How soft the gradient is. */
	soft: 'f32',
	/** Which way it rises from, radians. */
	angle: 'f32',
	/** Where the horizon, the band or the steps' line sits, widths below the centre. */
	level: 'f32',
	/** The swirl's and pinwheel's arms. */
	arms: 'f32',
	/** How tightly they wind. */
	twist: 'f32',
	/** How fast it moves, cycles a second. */
	rate: 'f32',
	/** The steps' block, widths. */
	block: 'f32',
	/** The orb's radius, widths, and what the pill is sized from. */
	sizeW: 'f32',
	/** The centre or pivot, 0–1 from the top left. */
	centre: 'vec2f',
	/** Where the shapes' noise starts. */
	offset: 'vec2f',
};

/**
 * WGSL: `gradientTone(c, H, t)`, the tone 0–1 at a point (in widths from
 * the top left; H the height in widths) at a time: `gradientTone` in
 * ./dither-gradient.js is the same in JavaScript.
 */
const WGSL_TONE = `
fn gradientTone(c: vec2f, H: f32, t: f32) -> f32 {
	let p = c - vec2f(u.centre.x, u.centre.y * H);
	let s = sin(u.angle);
	let k = cos(u.angle);
	let x = p.x * k + p.y * s;
	let v = p.y * k - p.x * s;
	let ph = t * u.rate;
	if (u.shape > 4.5) {
		// the orb and the pill: a soft glow wandering slowly about the centre
		let w = vec2f(gnoise(vec2f(ph * 0.9 + u.offset.x, u.offset.y)), gnoise(vec2f(u.offset.x, ph * 0.9 + u.offset.y))) - 0.5;
		var d = vec2f(x, v) - w * 0.24;
		if (u.shape > 5.5) { d.x = max(abs(d.x) - u.sizeW * 1.1, 0.0); }
		let r0 = max(select(u.sizeW, u.sizeW * 0.55, u.shape > 5.5), 0.02) * (1.0 + 0.08 * sin(6.2831853 * ph));
		let e = clamp(u.soft, 0.05, 1.0);
		return exp(-pow(length(d) / r0, 2.0) * (1.2 / e));
	}
	if (u.shape < 0.5) {
		let h = u.level + 0.07 * sin(6.2831853 * (x * 1.1 + ph)) + 0.22 * (gnoise(vec2f(x * 2.2 + u.offset.x, ph * 0.8 + u.offset.y)) - 0.5);
		return smoothstep(-u.soft * 0.5, u.soft * 0.5, v - h);
	}
	if (u.shape < 1.5) {
		let d = v - u.level - 0.22 * sin(6.2831853 * ph) - 0.18 * (gnoise(vec2f(x * 1.6 + u.offset.x, ph + u.offset.y)) - 0.5);
		let w = max(u.soft * 0.5, 0.02);
		return exp(-(d * d) / (w * w));
	}
	let r = length(p);
	let a = atan2(p.y, p.x);
	if (u.shape < 3.5) {
		let wind = select(r * u.twist, log(max(r, 0.001)) * u.twist, u.shape < 2.5);
		let wave = 0.5 + 0.5 * cos(6.2831853 * (a / 6.2831853 * u.arms + wind - ph));
		let e = clamp(u.soft, 0.02, 1.0) * 0.5;
		return smoothstep(0.6 - e, 0.6 + e, wave) * (0.5 + 0.5 * smoothstep(0.15, 0.8, r)) * smoothstep(0.08, 0.42, r);
	}
	let bw = u.block;
	let col = floor(x / bw);
	let hc = hash33(vec3f(col, u.offset.x, u.offset.y));
	let line = u.level + (hc.x - 0.5) * 0.16 + 0.06 * sin(6.2831853 * (ph + hc.y));
	let y = floor(v / bw) * bw;
	return clamp((y - line) / max(u.soft * 0.6, 0.02), 0.0, 1.0);
}
`;

/** The shader: the dot under a pixel, the shape's tone at its middle, and how much of the pixel it covers. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_QUIET}
${WGSL_HASH33}
${WGSL_GRADIENT_NOISE}
${WGSL_BAYER}
${WGSL_TONE}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// Canvas pixels from the top left, the dot under them, and where in it (−0.5 to 0.5).
	let px = pos.xy;
	let cell = floor(px / u.pitch);
	let local = px / u.pitch - cell - 0.5;
	let c = (cell + 0.5) / u.size.x;
	let H = u.size.y / u.size.x;
	var tone = clamp(gradientTone(c, H, u.time), 0.0, 1.0);

	let q = vec2f(c.x - 0.5, (0.5 * u.size.y - (cell.y + 0.5)) / u.size.x) * u.size.x / u.size.y;
	// squared, so a smooth tone clears well inside the radius (a ramp alone leaves half-tone dots behind copy)
	let open = mix(1.0 - u.quiet.w, 1.0, quietOpen(q, u.quiet));
	tone *= open * open;

	var lit: f32;
	if (u.mode < 0.5) {
		let inside = step(max(abs(local.x), abs(local.y)), u.fill * 0.5);
		lit = step(bayer8(cell), tone - 0.5 / 64.0) * inside;
	} else {
		let aa = 0.75 / u.pitch;
		let r = 0.7071 * sqrt(tone) * u.fill;
		lit = (1.0 - smoothstep(r - aa, r + aa, length(local))) * step(0.004, tone);
	}

	let tq = select(tone, floor(tone * u.steps + 0.5) / u.steps, u.steps > 0.5);
	let col = fromOklab(select(mix(u.mid, u.high, tq * 2.0 - 1.0), mix(u.low, u.mid, tq * 2.0), tq < 0.5));
	return vec4f(col * lit + u.bg.rgb * u.bg.a * (1.0 - lit), lit + u.bg.a * (1.0 - lit));
}
`;

/**
 * Starts the gradient on an element: a canvas inside it (its first), at
 * the stage's capped pixel ratio, the dots worked out a pixel at a time.
 *
 * @param {HTMLElement} el The element.
 * @param {import('./dither-gradient.js').DitherGradientConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function ditherGradient(el, config) {
	const speed = config.speed ?? 1;
	/** A CSS colour in Oklab. */
	const lab = (/** @type {string} */ c) => toOklab(parseColor(c));
	let [low, mid, high] = gradientRamp(config).map(lab);
	const dot = Math.max(1, config.dot ?? GRADIENT_DEFAULTS.dot);
	const start = frameNow();

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		still: speed <= 0,
		// The dots are drawn at the canvas's own pixels: a lower resolution would blur them.
		adaptive: false,
		setup({ set }) {
			set({ bg: config.background ? [...parseColor(config.background), 1] : [0, 0, 0, 0] });
		},
		resize({ set, ratio }) {
			const cols = Math.max(1, el.clientWidth / dot);
			const rows = Math.max(1, el.clientHeight / dot);
			const s = gradientSettings(config, cols);
			set({
				size: [cols, rows],
				pitch: dot * ratio,
				shape: s.shapeIndex,
				mode: s.modeIndex,
				fill: s.fill,
				steps: s.steps,
				soft: s.soft,
				angle: s.rad,
				level: s.level,
				arms: s.arms,
				twist: s.twist,
				rate: s.rate,
				block: s.blockW,
				sizeW: s.size,
				centre: s.centre,
				offset: s.offset,
				quiet: quietUniform(config.quiet, cols / rows),
			});
		},
		frame({ set }, now) {
			set({ time: ((now - start) / 1000) * Math.max(0, speed), low, mid, high });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		[low, mid, high] = gradientRamp({ colors: next.colors }).map(lab);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
