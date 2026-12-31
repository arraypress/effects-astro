/**
 * @module @arraypress/effects-astro/lens-flare.gpu
 *
 * An anamorphic lens flare (./lens-flare.js), drawn with WebGPU: the same
 * settings, the same picture. The settings, the ghosts and the still are that
 * file's; here are the shader and what feeds it.
 */

import { createGpuStage, SLOW_FPS } from './gpu-stage.js';
import { flareSettings, FLARE_GHOSTS, MAX_GHOSTS } from './lens-flare.js';
import { WGSL_HASH33, WGSL_QUIET } from './wgsl.js';
import { parseColor } from './color.js';
import { quietUniform } from './glsl.js';
import { frameNow } from './loop.js';

export { flareStill } from './lens-flare.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	bg: 'vec3f',
	streak: 'vec3f',
	haze: 'vec3f',
	tint: 'array<vec3f, 3>',
	src: 'vec2f',
	len: 'f32',
	width: 'f32',
	power: 'f32',
	ghosts: 'f32',
	drift: 'f32',
	rate: 'f32',
	flicker: 'f32',
	grain: 'f32',
	seed: 'f32',
	ghost: `array<vec4f, ${MAX_GHOSTS}>`,
	quiet: 'vec4f',
};

/** The fragment shader, in WGSL. */
const SHADER = `
${WGSL_QUIET}
${WGSL_HASH33}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let px = pos.xy;
	let aspect = u.res.x / u.res.y;
	let p = px / u.res.y;                 // heights from the top left
	let mid = vec2f(0.5 * aspect, 0.5);
	let ph = 6.2831853 * u.time * u.rate;
	let s = u.src + u.drift * vec2f(sin(ph + u.seed), 0.55 * sin(ph * 0.71 + u.seed * 1.7));
	let flick = 1.0 + u.flicker * (sin(u.time * 7.3 + u.seed) * 0.6 + sin(u.time * 12.9) * 0.4);
	let pw = u.power * flick;
	let d = p - s;

	var col = u.bg;
	// the veil: light scattered in the glass, wide and dim round the source
	let veil = exp(-dot(d, d) * 6.0) * 0.22 + exp(-length(d) * 3.2) * 0.12;
	col += u.haze * veil * pw;

	// the streak: thin and long; its core whiter, its body the coating's colour, falling off along its length
	let along = abs(d.x) / (u.len * aspect);
	let fall = 1.0 / (1.0 + along * along * 7.0) * (1.0 - smoothstep(0.15, 1.0, along));
	let thin = exp(-abs(d.y) / u.width);
	let body = exp(-abs(d.y) / (u.width * 3.5));
	col += u.streak * (body * 0.55 + thin * 0.8) * fall * pw;
	col += vec3f(1.0) * thin * fall * fall * 0.9 * pw;
	// a second, fainter streak just off the first (the lens's other elements)
	let th2 = exp(-abs(d.y - u.width * 9.0) / (u.width * 1.2));
	col += u.streak * th2 * fall * 0.18 * pw;

	// the source: a small hot core and its glow
	let r = length(d);
	col += vec3f(1.0, 0.97, 0.92) * (exp(-r * r / 0.00012) * 1.6 + exp(-r * r / 0.0018) * 0.55) * pw;
	col += u.streak * exp(-r * r / 0.012) * 0.35 * pw;

	// the ghosts: on the line through the centre, squeezed upright, brighter at the rim, a little chromatic
	let axis = mid - s;
	for (var i = 0; i < ${MAX_GHOSTS}; i++) {
		if (f32(i) >= u.ghosts) { break; }
		let g = u.ghost[i];
		let c = s + axis * g.x;
		let q = (p - c) / vec2f(0.78, 1.0);
		let rr = length(q) / g.y;
		let tint = u.tint[i32(g.w)];
		let disc = 1.0 - smoothstep(0.82, 1.0, rr);
		let rim = smoothstep(0.7, 0.97, rr) * (1.0 - smoothstep(0.97, 1.06, rr));
		// red reaches a hair further than blue, as in a real ghost's edge
		let fringe = (1.0 - smoothstep(0.99, 1.06, rr)) - (1.0 - smoothstep(0.93, 1.0, rr));
		col += tint * (disc * 0.5 + rim * 0.45) * g.z * pw;
		col += vec3f(0.45, 0.08, -0.15) * fringe * g.z * 0.3 * pw;
	}

	let qc = vec2f(p.x - 0.5 * aspect, 0.5 - p.y);
	col = mix(u.bg, col, mix(1.0 - u.quiet.w, 1.0, quietOpen(qc, u.quiet)));
	// a soft filmic shoulder, so the hot parts burn to white rather than clip
	col = 1.0 - exp(-col * 1.25);
	col += (hash33(vec3f(px, floor(u.time * 24.0))).x - 0.5) * u.grain;
	return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

/**
 * Starts the flare on an element: a canvas inside it (its first).
 *
 * @param {HTMLElement} el The element.
 * @param {import('./lens-flare.js').LensFlareConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function lensFlare(el, config) {
	const o = flareSettings(config);
	const start = frameNow();

	const { stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		alpha: false,
		still: o.speed <= 0,
		fps: SLOW_FPS, // slow motion: every other frame of a 60 Hz screen is as smooth to the eye
		setup({ set }) {
			set({
				bg: parseColor(o.background),
				streak: parseColor(o.streak),
				haze: parseColor(o.haze),
				tint: [parseColor(o.ghost), parseColor(o.streak), [0.35, 0.95, 0.6]],
				len: o.length,
				width: o.width,
				power: o.power,
				ghosts: Math.min(MAX_GHOSTS, Math.max(0, o.ghosts)),
				drift: o.drift,
				rate: o.rate,
				flicker: o.flicker,
				grain: o.grain,
				seed: o.seed,
				ghost: FLARE_GHOSTS,
			});
		},
		resize({ set }) {
			const w = Math.max(1, el.clientWidth);
			const h = Math.max(1, el.clientHeight);
			set({ src: [o.source[0] * (w / h), o.source[1]], quiet: quietUniform(config.quiet, w / h) });
		},
		frame({ set }, now) {
			set({ time: ((now - start) / 1000) * Math.max(0, o.speed) });
		},
	});
	return stop;
}
