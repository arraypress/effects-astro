/**
 * @module @arraypress/effects-astro/light-leak.gpu
 *
 * A soft, slow colour field (./light-leak.js), drawn with WebGPU: the same
 * settings, the same picture. The settings, the colours and the still are that
 * file's; here are the shader and what feeds it.
 *
 * After `lavalamp_bg`, a Processing sketch shared with the owner
 * (2026-11-20); its lattice hash is Dave Hoskins' Hash without Sine (MIT,
 * © 2014 David Hoskins). Both as in ./light-leak.js.
 */

import { createGpuStage, SLOW_FPS } from './gpu-stage.js';
import { LEAK_DEFAULTS, LEAK_BREATH, LEAK_BREATH_RATE, LEAK_RESOLUTION, clampOctaves, leakColors } from './light-leak.js';
import { WGSL_OKLAB, WGSL_QUIET } from './wgsl.js';
import { parseColor, toOklab } from './color.js';
import { quietUniform } from './glsl.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

export { lightLeakStill } from './light-leak.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	drift: 'f32',
	scale: 'f32',
	warp: 'f32',
	octaves: 'f32',
	contrast: 'f32',
	offset: 'vec2f',
	tone: 'f32',
	ramp: 'array<vec3f, 4>',
	quiet: 'vec4f',
};

/**
 * WGSL: `leakHash`, `leakNoise` and `leakFbm(p, octaves)`, the same as
 * `leakHash`, `valueNoise` and `fbm` in ./light-leak.js.
 */
const WGSL_FIELD = `
// A random number, 0-1, for a point of the lattice.
fn leakHash(p: vec2f) -> f32 {
	var p3 = fract(p.xyx * 0.1031);
	p3 += dot(p3, p3.yzx + 33.33);
	return fract((p3.x + p3.y) * p3.z);
}
// Smooth value noise, 0-1.
fn leakNoise(p: vec2f) -> f32 {
	let i = floor(p);
	var f = p - i;
	f = f * f * (3.0 - 2.0 * f);
	let a = leakHash(i);
	let b = leakHash(i + vec2f(1.0, 0.0));
	let c = leakHash(i + vec2f(0.0, 1.0));
	let d = leakHash(i + vec2f(1.0, 1.0));
	return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
// Up to four octaves of it, brought back to 0-1.
fn leakFbm(p: vec2f, octaves: f32) -> f32 {
	var v = 0.0;
	var amp = 0.5;
	var freq = 1.0;
	for (var i = 0; i < 4; i++) {
		if (f32(i) >= octaves) { break; }
		v += amp * leakNoise(p * freq);
		freq *= 2.0;
		amp *= 0.5;
	}
	return v / (1.0 - amp * 2.0);
}
// The noise with its contrast raised about the middle.
fn leakShape(n: f32, contrast: f32) -> f32 {
	return clamp((n - 0.5) * contrast + 0.5, 0.0, 1.0);
}
`;

/** The fragment shader, in WGSL. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_QUIET}
${WGSL_FIELD}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// From the top left, as the JavaScript twin measures it.
	let px = pos.xy;
	var p = (px - 0.5 * u.res) / min(u.res.x, u.res.y) * u.scale + u.offset;
	let t = u.time * u.drift;
	if (u.warp > 0.0) {
		let wx = leakNoise(p * 0.5 + vec2f(t * 0.2, 0.0));
		let wy = leakNoise(p * 0.5 + vec2f(0.0, t * 0.2));
		p += vec2f(wx, wy) * u.warp;
	}
	var n1 = leakShape(leakFbm(p + vec2f(0.0, 0.1) + vec2f(sin(t * 0.57), cos(t * 0.47)), u.octaves), u.contrast);
	var n2 = leakShape(leakFbm(p + vec2f(0.1, 0.0) + vec2f(cos(t * 0.42), sin(t * 0.72)), u.octaves), u.contrast);
	var n3 = leakShape(leakFbm(p + vec2f(0.6, 0.2) + vec2f(sin(t * 0.27), cos(t * 0.32)), u.octaves), u.contrast);
	let q = vec2f(px.x - 0.5 * u.res.x, 0.5 * u.res.y - px.y) / u.res.y;
	let open = mix(1.0 - u.quiet.w, 1.0, quietOpen(q, u.quiet));
	n1 = mix(u.tone, n1, open);
	n2 = mix(u.tone, n2, open);
	n3 = mix(u.tone, n3, open);
	var col = fromOklab(mix(mix(u.ramp[0], u.ramp[1], n1), mix(u.ramp[2], u.ramp[3], n2), n3));
	col *= 1.0 - ${LEAK_BREATH.toFixed(3)} * (0.5 - 0.5 * sin(u.time * ${LEAK_BREATH_RATE.toFixed(3)}));
	// a dither of one level, so the wide ramps do not band (its rows are counted from the bottom)
	col += (leakHash(vec2f(px.x, u.res.y - px.y)) - 0.5) / 255.0;
	return vec4f(col, 1.0);
}
`;

/**
 * Starts the light leak on an element: a canvas inside it (its first),
 * filling it, opaque.
 *
 * @param {HTMLElement} el The element.
 * @param {import('./light-leak.js').LightLeakConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function lightLeak(el, config) {
	const o = { ...LEAK_DEFAULTS, ...config };
	const speed = Math.max(0, config.speed ?? 1);
	/**
	 * Colours as the shader takes them.
	 *
	 * @param {string[]} colors CSS colours.
	 * @returns {[number, number, number][]} Them in Oklab.
	 */
	const labs = (colors) => colors.map((c) => toOklab(parseColor(c)));
	let ramp = labs(leakColors(config));
	const start = frameNow();

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		alpha: false,
		scale: LEAK_RESOLUTION,
		still: speed <= 0,
		fps: SLOW_FPS, // slow motion: every other frame of a 60 Hz screen is as smooth to the eye
		setup({ set }) {
			set({
				scale: o.scale,
				warp: Math.max(0, o.warp),
				octaves: clampOctaves(config.octaves),
				contrast: Math.max(0, o.contrast),
				offset: config.offset ?? [0, 0],
				tone: Math.min(1, Math.max(0, o.quietTone)),
				drift: Math.max(0, o.drift),
			});
		},
		resize({ set, canvas }) {
			set({ quiet: quietUniform(config.quiet, canvas.width / canvas.height) });
		},
		frame({ set }, now) {
			set({ time: ((now - start) / 1000) * speed, ramp });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		ramp = labs(leakColors({ colors: next.colors }));
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
