/**
 * @module @arraypress/effects-astro/fluted-glow.gpu
 *
 * A soft light seen through reeded glass (./fluted-glow.js), drawn with
 * WebGPU: the same settings, the same picture. The settings, the colours and the
 * still are that file's; here are the shader and what feeds it.
 */

import { createGpuStage, SLOW_FPS } from './gpu-stage.js';
import { glowSettings, glowColors } from './fluted-glow.js';
import { WGSL_OKLAB, WGSL_HASH33, WGSL_QUIET } from './wgsl.js';
import { parseColor, toOklab } from './color.js';
import { quietUniform } from './glsl.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

export { glowStill } from './fluted-glow.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	flutes: 'f32',
	squeeze: 'f32',
	seams: 'f32',
	grain: 'f32',
	bg: 'vec3f',
	shape: 'f32',
	size: 'f32',
	thick: 'f32',
	glow: 'f32',
	breathe: 'f32',
	drift: 'f32',
	rate: 'f32',
	centre: 'vec2f',
	seed: 'f32',
	quiet: 'vec4f',
	ramp: 'array<vec3f, 3>',
};

/**
 * WGSL: `glowAt(p, t)`, how bright the light behind the glass is at a point
 * (heights from the top left), 0–1 and beyond at its hottest. `glowAt` in
 * ./fluted-glow.js is the same in JavaScript.
 */
const WGSL_GLOW = `
// Its shape by number, in the order of GLOW_SHAPES: a ring, an orb, or light rising from below.
fn glowAt(p: vec2f, t: f32) -> f32 {
	let ph = 6.2831853 * t * u.rate;
	let grow = 1.0 + u.breathe * sin(ph + u.seed);
	let c = u.centre + u.drift * vec2f(sin(ph * 0.7 + u.seed * 1.3), cos(ph * 0.53 + u.seed * 0.7));
	if (u.shape < 0.5) {
		let d = (length(p - c) - u.size * grow) / max(u.thick, 0.01);
		return u.glow * exp(-d * d);
	}
	if (u.shape < 1.5) {
		let d = length(p - c) / max(u.size * grow, 0.01);
		return u.glow * exp(-d * d * 1.6);
	}
	let top = u.centre.y * 2.0 - u.size * grow;
	let sway = 0.06 * sin(p.x * 5.0 + ph + u.seed);
	return u.glow * smoothstep(top - 0.25, top + 0.55, p.y + sway);
}
`;

/** The fragment shader, in WGSL. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_QUIET}
${WGSL_HASH33}
${WGSL_GLOW}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let px = pos.xy;
	let aspect = u.res.x / u.res.y;
	// Heights from the top left; the flutes measured in widths.
	let p = px / u.res.y;
	let fw = 1.0 / u.flutes;
	let fx = px.x / u.res.x;
	let idx = floor(fx / fw);
	let local = (fx / fw - idx) * 2.0 - 1.0;
	let sx = ((idx + 0.5) * fw + local * 0.5 * fw * u.squeeze) * aspect;
	var i = glowAt(vec2f(sx, p.y), u.time);

	let q = vec2f(p.x - 0.5 * aspect, 0.5 - p.y);
	i *= mix(1.0 - u.quiet.w, 1.0, quietOpen(q, u.quiet));

	// The ramp: ground, deep, mid, hot, by how bright.
	var lab = mix(u.bg, u.ramp[0], smoothstep(0.0, 0.35, i));
	lab = mix(lab, u.ramp[1], smoothstep(0.3, 0.75, i));
	lab = mix(lab, u.ramp[2], smoothstep(0.8, 1.2, i));
	var col = fromOklab(lab);

	// Each flute a little darker toward its seams, a highlight on its left seam, a shadow on its right.
	var seam = 1.0 - u.seams * 0.35 * (1.0 - cos(local * 1.5707963));
	seam += u.seams * 0.25 * (1.0 - smoothstep(-1.0, -0.86, local)) * (0.3 + i);
	seam -= u.seams * 0.3 * smoothstep(0.86, 1.0, local);
	col *= seam;
	col += (hash33(vec3f(px, floor(u.time * 24.0))).x - 0.5) * u.grain;
	return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

/**
 * Starts the light on an element: a canvas inside it (its first), at the
 * stage's capped pixel ratio.
 *
 * @param {HTMLElement} el The element.
 * @param {import('./fluted-glow.js').FlutedGlowConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function flutedGlow(el, config) {
	const o = glowSettings(config);
	/**
	 * A colour as the shader takes it.
	 *
	 * @param {string} c A CSS colour.
	 * @returns {[number, number, number]} It in Oklab.
	 */
	const lab = (c) => toOklab(parseColor(c));
	let ramp = glowColors(config).map(lab);
	const start = frameNow();

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		alpha: false,
		still: o.speed <= 0,
		fps: SLOW_FPS, // slow motion: every other frame of a 60 Hz screen is as smooth to the eye
		setup({ set }) {
			set({
				flutes: Math.max(1, o.flutes),
				squeeze: o.squeeze,
				seams: o.seams,
				grain: o.grain,
				bg: lab(o.background),
				shape: o.shapeIndex,
				size: o.size,
				thick: o.thickness,
				glow: o.glow,
				breathe: o.breathe,
				drift: o.drift,
				rate: o.rate,
				seed: o.seed,
			});
		},
		resize({ set }) {
			const w = Math.max(1, el.clientWidth);
			const h = Math.max(1, el.clientHeight);
			set({ centre: [o.centre[0] * (w / h), o.centre[1]], quiet: quietUniform(config.quiet, w / h) });
		},
		frame({ set }, now) {
			set({ time: ((now - start) / 1000) * Math.max(0, o.speed), ramp });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		ramp = glowColors({ colors: next.colors }).map(lab);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
