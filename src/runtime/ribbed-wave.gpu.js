/**
 * @module @arraypress/effects-astro/ribbed-wave.gpu
 *
 * Lit ribs (./ribbed-wave.js), drawn with WebGPU: the same settings, the
 * same picture. The settings, the light and the still are that file's; here are
 * the shader and what feeds it.
 */

import { createGpuStage, SLOW_FPS } from './gpu-stage.js';
import { ribSettings, ribColors, lightAt, RIB_CROSS } from './ribbed-wave.js';
import { WGSL_OKLAB, WGSL_HASH33, WGSL_QUIET } from './wgsl.js';
import { parseColor, toOklab } from './color.js';
import { quietUniform } from './glsl.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

export { ribbedStill } from './ribbed-wave.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	mode: 'f32',
	profile: 'f32',
	ridges: 'f32',
	dir: 'vec2f',
	centre: 'vec2f',
	amp: 'f32',
	waves: 'f32',
	twist: 'f32',
	rate: 'f32',
	seed: 'f32',
	gloss: 'f32',
	depth: 'f32',
	grain: 'f32',
	light: 'vec3f',
	bg: 'vec3f',
	quiet: 'vec4f',
	ramp: 'array<vec3f, 3>',
};

/**
 * WGSL: `ridge(q, t)`, the ridge coordinate at a point (heights from the middle, y down), its gradient, and the slow tilt
 * the wave gives the whole surface. `ridgeAt` in ./ribbed-wave.js is the same in JavaScript.
 */
const WGSL_RIDGE = `
const TAU = 6.2831853;
struct Ridge { u: f32, g: vec2f, tilt: vec2f }
fn ridge(q: vec2f, t: f32) -> Ridge {
	let ph = TAU * u.rate * t + u.seed;
	let k = TAU * u.waves;
	if (u.mode < 0.5) {
		let nrm = vec2f(-u.dir.y, u.dir.x);
		let a = dot(q, u.dir);
		let c = dot(q, nrm);
		let a2 = k * 0.57 * a + ${RIB_CROSS.toFixed(2)} * c - ph * 0.7 + u.seed * 1.7;
		let d = u.amp * (sin(k * a + ph) + 0.45 * sin(a2));
		let da = u.amp * (k * cos(k * a + ph) + 0.45 * k * 0.57 * cos(a2));
		let dc = u.amp * 0.45 * ${RIB_CROSS.toFixed(2)} * cos(a2);
		return Ridge((c + d) * u.ridges, (u.dir * da + nrm * (1.0 + dc)) * u.ridges, -(u.dir * da + nrm * dc) * 0.35);
	}
	let v = q - u.centre;
	let r = max(length(v), 1e-4);
	let n = u.ridges / TAU;
	let w = u.amp * sin(k * r - ph);
	let dw = u.amp * k * cos(k * r - ph);
	return Ridge((atan2(v.y, v.x) + TAU * u.twist * r + w) * n, (vec2f(-v.y, v.x) / (r * r) + (TAU * u.twist + dw) * v / r) * n, -dw * (v / r) * 0.35);
}
`;

const SHADER = `
${WGSL_OKLAB}
${WGSL_QUIET}
${WGSL_HASH33}
${WGSL_RIDGE}

// How lit a ridge is at ridge coordinate at (its section from the fraction), and the glint on it (y).
fn shade(at: f32, dir: vec2f, tilt: vec2f) -> vec2f {
	let s = fract(at) * 2.0 - 1.0;
	var n: vec3f;
	var occ: f32;
	if (u.profile < 0.5) {
		let sc = clamp(s, -0.985, 0.985);
		let z = sqrt(1.0 - sc * sc);
		n = vec3f(dir * sc, z);
		occ = mix(1.0 - u.depth, 1.0, sqrt(z));
	} else {
		// a fin: a long face rising across the ridge, a short steep one falling back
		let f = (s + 1.0) * 0.5;
		let back = smoothstep(0.76, 0.84, f);
		n = normalize(mix(vec3f(-dir * 0.55, 1.0), vec3f(dir * 2.2, 1.0), back));
		occ = mix(mix(1.0 - u.depth, 1.0, smoothstep(0.0, 0.8, f)), 1.0 - u.depth * 0.6, back);
	}
	n = normalize(n + vec3f(tilt, 0.0));
	let diff = max(dot(n, u.light), 0.0);
	let h = normalize(u.light + vec3f(0.0, 0.0, 1.0));
	return vec2f((0.06 + 0.94 * diff) * occ, pow(max(dot(n, h), 0.0), 28.0) * occ);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let px = pos.xy;
	let aspect = u.res.x / u.res.y;
	let q = px / u.res.y - vec2f(0.5 * aspect, 0.5);
	let rib = ridge(q, u.time);
	let slope = max(length(rib.g), 1e-4);
	let dir = rib.g / slope;
	// ridges a pixel: three samples across it, and past a third of a ridge a pixel, the average
	let fw = slope / u.res.y;
	let lit = (shade(rib.u - fw * 0.33, dir, rib.tilt) + shade(rib.u, dir, rib.tilt) + shade(rib.u + fw * 0.33, dir, rib.tilt)) / 3.0;
	let even = smoothstep(0.25, 0.6, fw);
	var i = mix(lit.x, 0.4 * (0.06 + 0.94 * max(u.light.z, 0.0)) * (1.0 - u.depth * 0.4), even);
	var sp = lit.y * (1.0 - even);

	// the light pools on the side it comes from
	let toward = normalize(u.light.xy + vec2f(1e-4));
	i *= 0.5 + 0.75 * smoothstep(-0.85, 0.7, dot(q, toward));
	let open = mix(1.0 - u.quiet.w, 1.0, quietOpen(vec2f(q.x, -q.y), u.quiet));
	i *= open;
	sp *= open;

	var lab = mix(u.bg, u.ramp[0], smoothstep(0.0, 0.3, i));
	lab = mix(lab, u.ramp[1], smoothstep(0.25, 0.65, i));
	lab = mix(lab, u.ramp[2], smoothstep(0.6, 1.05, i));
	let glint = vec3f(min(1.0, u.ramp[2].x + 0.12), u.ramp[2].yz * 0.5);
	lab = mix(lab, glint, clamp(sp * u.gloss, 0.0, 1.0));
	var col = fromOklab(lab);
	col += (hash33(vec3f(px, floor(u.time * 24.0))).x - 0.5) * u.grain;
	return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

/**
 * Starts the ribs on an element: a canvas inside it (its first), at the stage's capped pixel ratio.
 *
 * @param {HTMLElement} el The element.
 * @param {import('./ribbed-wave.js').RibbedWaveConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function ribbedWave(el, config) {
	const o = ribSettings(config);
	const lab = (/** @type {string} */ c) => toOklab(parseColor(c));
	let ramp = ribColors(config).map(lab);
	const start = frameNow();
	const r = (o.angle * Math.PI) / 180;

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		alpha: false,
		still: o.speed <= 0,
		fps: SLOW_FPS, // a slow wave: every other frame of a 60 Hz screen is as smooth to the eye
		setup({ set }) {
			set({
				mode: o.modeIndex,
				profile: o.profileIndex,
				ridges: o.count,
				dir: [Math.cos(r), Math.sin(r)],
				amp: o.amplitude,
				waves: o.waves,
				twist: o.twist,
				rate: o.rate,
				seed: o.seed,
				gloss: Math.min(1, Math.max(0, o.gloss)),
				depth: Math.min(1, Math.max(0, o.depth)),
				grain: o.grain,
				bg: lab(o.background),
			});
		},
		resize({ set }) {
			const aspect = Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight);
			set({ centre: [(o.centre[0] - 0.5) * aspect, o.centre[1] - 0.5], quiet: quietUniform(config.quiet, aspect) });
		},
		frame({ set }, now) {
			const time = ((now - start) / 1000) * Math.max(0, o.speed);
			set({ time, light: lightAt(o, time), ramp });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		ramp = ribColors({ colors: next.colors }).map(lab);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
