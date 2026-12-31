/**
 * @module @arraypress/effects-astro/fluid-folds.gpu
 *
 * Glossy folds of liquid colour (./fluid-folds.js), drawn with WebGPU: the
 * same settings, the same picture. The settings, the colours and the still are that
 * file's; here are the shader and what feeds it.
 */

import { createGpuStage, SLOW_FPS } from './gpu-stage.js';
import { foldSettings, foldColors } from './fluid-folds.js';
import { WGSL_OKLAB, WGSL_HASH33, WGSL_GRADIENT_NOISE, WGSL_QUIET } from './wgsl.js';
import { parseColor, toOklab } from './color.js';
import { quietUniform } from './glsl.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

export { foldsStill } from './fluid-folds.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	style: 'f32',
	scale: 'f32',
	warp: 'f32',
	rate: 'f32',
	level: 'f32',
	hueRate: 'f32',
	seed: 'f32',
	gloss: 'f32',
	light: 'vec2f',
	grain: 'f32',
	bg: 'vec3f',
	quiet: 'vec4f',
	ramp: 'array<vec3f, 3>',
};

/**
 * WGSL: `foldHeight(p, t)` (heights from the top left) and `foldHue(p, t)`,
 * the same as `foldHeight` and `foldHue` in ./fluid-folds.js.
 */
const WGSL_FOLDS = `
// Three octaves of noise, 0-1.
fn fbm3(p: vec2f) -> f32 {
	return 0.55 * gnoise(p) + 0.3 * gnoise(p * 2.03 + 17.1) + 0.15 * gnoise(p * 4.01 + 41.7);
}
// How high the liquid stands at a point, 0-1.
fn foldHeight(p: vec2f, t: f32) -> f32 {
	let ph = t * u.rate;
	let q = p * u.scale + vec2f(u.seed, u.seed * 0.7);
	if (u.style < 0.5) {
		let w = vec2f(fbm3(q * 0.8 + vec2f(ph, 0.0)), fbm3(q * 0.8 + vec2f(5.2, 1.3 - ph))) - 0.5;
		let r = q + u.warp * 2.0 * w;
		return 0.5 + 0.5 * sin(6.2831853 * (fbm3(r) * 2.6 + ph * 0.5));
	}
	let w = vec2f(fbm3(vec2f(q.x * 0.5 + ph, q.y * 0.3)), 0.0) - 0.5;
	let y = q.y * 2.2 + u.warp * 1.6 * (fbm3(vec2f(q.x * 0.7 - ph * 0.6, q.y * 0.6)) - 0.5) + w.x;
	let ridge = 0.5 + 0.5 * sin(6.2831853 * y + 2.0 * sin(q.x * 1.3 + ph * 2.0));
	let sky = smoothstep(u.level - 0.25, u.level + 0.1, p.y);
	return ridge * sky;
}
// Where on the colour ramp a point is, 0-1 and round.
fn foldHue(p: vec2f, t: f32) -> f32 {
	return fract(gnoise(p * u.hueRate * 1.7 + vec2f(u.seed * 1.3 + t * u.rate * 0.6, u.seed)) * 1.4 + p.x * 0.18);
}
`;

/** The fragment shader, in WGSL. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_QUIET}
${WGSL_HASH33}
${WGSL_GRADIENT_NOISE}
${WGSL_FOLDS}

// The colour (Oklab) at a place on the ramp.
fn rampAt(h: f32) -> vec3f {
	// deep, mid, hot, and round again to deep, so the hue drifts without a seam
	let x = h * 3.0;
	if (x < 1.0) { return mix(u.ramp[0], u.ramp[1], x); }
	if (x < 2.0) { return mix(u.ramp[1], u.ramp[2], x - 1.0); }
	return mix(u.ramp[2], u.ramp[0], x - 2.0);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let px = pos.xy;
	let p = px / u.res.y;
	let e = 1.5 / u.res.y;
	let h = foldHeight(p, u.time);
	let hx = foldHeight(p + vec2f(e, 0.0), u.time);
	let hy = foldHeight(p + vec2f(0.0, e), u.time);
	// the surface's slope, in heights of the frame
	let n = normalize(vec3f((h - hx) / e * 0.06, (h - hy) / e * 0.06, 1.0));
	let L = normalize(vec3f(u.light, 0.9));
	let diff = clamp(dot(n, L), 0.0, 1.0);
	let spec = pow(clamp(dot(n, normalize(L + vec3f(0.0, 0.0, 1.0))), 0.0, 1.0), mix(8.0, 60.0, u.gloss)) * u.gloss;
	let body = smoothstep(0.08, 0.95, h);

	let hue = foldHue(p, u.time);
	let lab = mix(u.bg, rampAt(hue), body * (0.18 + 0.82 * diff));
	var col = fromOklab(lab);
	// an iridescent rim where a fold turns away, in the next colour round the ramp, and the glossy highlight on top
	let rim = pow(clamp(1.0 - n.z, 0.0, 1.0), 1.5) * 2.2;
	col += fromOklab(rampAt(fract(hue + 0.33))) * rim * body * 0.6;
	col += spec * mix(vec3f(1.0), fromOklab(rampAt(fract(hue + 0.66))), 0.4) * body * 1.3;

	let q = vec2f(p.x - 0.5 * u.res.x / u.res.y, 0.5 - p.y);
	col *= mix(1.0 - u.quiet.w, 1.0, quietOpen(q, u.quiet));
	col += (hash33(vec3f(px, floor(u.time * 24.0))).x - 0.5) * u.grain;
	return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

/**
 * Starts the folds on an element: a canvas inside it (its first), at the
 * stage's capped pixel ratio.
 *
 * @param {HTMLElement} el The element.
 * @param {import('./fluid-folds.js').FluidFoldsConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function fluidFolds(el, config) {
	const o = foldSettings(config);
	/**
	 * A colour as the shader takes it.
	 *
	 * @param {string} c A CSS colour.
	 * @returns {[number, number, number]} It in Oklab.
	 */
	const lab = (c) => toOklab(parseColor(c));
	let ramp = foldColors(config).map(lab);
	const a = (o.light * Math.PI) / 180;
	const start = frameNow();

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		alpha: false,
		still: o.speed <= 0,
		fps: SLOW_FPS, // slow motion: every other frame of a 60 Hz screen is as smooth to the eye
		setup({ set }) {
			set({
				style: o.styleIndex,
				scale: o.scale,
				warp: o.warp,
				rate: o.rate,
				level: o.level,
				hueRate: o.hue,
				seed: o.seed,
				gloss: o.gloss,
				light: [Math.sin(a), Math.cos(a)],
				grain: o.grain,
				bg: lab(o.background),
			});
		},
		resize({ set }) {
			const w = Math.max(1, el.clientWidth);
			const h = Math.max(1, el.clientHeight);
			set({ quiet: quietUniform(config.quiet, w / h) });
		},
		frame({ set }, now) {
			set({ time: ((now - start) / 1000) * Math.max(0, o.speed), ramp });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		ramp = foldColors({ colors: next.colors }).map(lab);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
