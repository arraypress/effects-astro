/**
 * @module @arraypress/effects-astro/sun-wall.gpu
 *
 * Low sunlight on a plaster wall (./sun-wall.js), drawn with WebGPU: the same
 * settings, the same picture. The settings and the still are that file's; here are
 * the shader and what feeds it.
 */

import { createGpuStage, SLOW_FPS } from './gpu-stage.js';
import { sunSettings } from './sun-wall.js';
import { WGSL_HASH33, WGSL_GRADIENT_NOISE, WGSL_QUIET } from './wgsl.js';
import { parseColor } from './color.js';
import { quietUniform } from './glsl.js';
import { frameNow } from './loop.js';

export { sunWallStill } from './sun-wall.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	mode: 'f32',
	wall: 'vec3f',
	sun: 'vec3f',
	exposure: 'f32',
	ambient: 'f32',
	angle: 'f32',
	slats: 'f32',
	open: 'f32',
	soft: 'f32',
	patchAt: 'vec2f',
	size: 'vec2f',
	band: 'f32',
	bow: 'f32',
	drift: 'f32',
	rate: 'f32',
	grain: 'f32',
	seed: 'f32',
	quiet: 'vec4f',
};

/** The fragment shader, in WGSL. */
const SHADER = `
${WGSL_QUIET}
${WGSL_HASH33}
${WGSL_GRADIENT_NOISE}

// red (0) to violet (1): the visible spectrum as a prism spreads it, brightest in the yellow-green
fn spectrum(x: f32) -> vec3f {
	var c = mix(vec3f(1.0, 0.08, 0.04), vec3f(1.0, 0.55, 0.05), smoothstep(0.0, 0.2, x));
	c = mix(c, vec3f(1.0, 0.95, 0.2), smoothstep(0.15, 0.35, x));
	c = mix(c, vec3f(0.35, 1.0, 0.25), smoothstep(0.32, 0.5, x));
	c = mix(c, vec3f(0.1, 0.8, 1.0), smoothstep(0.48, 0.66, x));
	c = mix(c, vec3f(0.2, 0.3, 1.0), smoothstep(0.62, 0.82, x));
	c = mix(c, vec3f(0.55, 0.15, 0.95), smoothstep(0.8, 1.0, x));
	let off = (x - 0.36) / 0.3;
	let lum = 0.55 + 0.45 * exp(-off * off);
	return c * lum;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let px = pos.xy;
	let aspect = u.res.x / u.res.y;
	let p = px / u.res.y;
	let ph = 6.2831853 * u.time * u.rate;
	let creep = u.drift * vec2f(sin(ph + u.seed), 0.6 * cos(ph * 0.8 + u.seed));
	let c = u.patchAt + creep;
	// into the light's frame: v runs along the fall (downward, tilted by the angle), u across it
	let a = radians(u.angle);
	let d = p - c;
	let uv = vec2f(cos(a) * d.x + sin(a) * d.y, -sin(a) * d.x + cos(a) * d.y);
	let hs = 0.5 * u.size * vec2f(aspect, 1.0);
	// the patch, skewed along the fall as a window thrown at a low sun
	let s = vec2f(uv.x - uv.y * 0.35, uv.y);
	let edgeSoft = 0.012 + u.soft * 0.05 * clamp(0.5 + 0.5 * s.y / max(hs.y, 0.01), 0.0, 1.0);
	let lamp = (1.0 - smoothstep(hs.x - edgeSoft, hs.x + edgeSoft, abs(s.x))) * (1.0 - smoothstep(hs.y - edgeSoft, hs.y + edgeSoft, abs(s.y)));

	var light = vec3f(0.0);
	if (u.mode < 0.5) {
		// the bars: across the fall, their pitch from the slat count; penumbra growing with the throw (downward)
		let pitch = (2.0 * hs.y) / u.slats;
		let tilt = u.open + 0.06 * sin(ph * 1.3 + u.seed * 2.0);
		let k = fract((s.y + hs.y) / pitch);
		let thr = clamp(0.5 + s.y / max(2.0 * hs.y, 0.01), 0.0, 1.0);
		let pen = 0.015 + u.soft * 0.11 * thr;
		let bar = smoothstep(0.0, pen, k) * (1.0 - smoothstep(tilt - pen, tilt, k));
		light = u.sun * bar * lamp * 1.9;
	} else {
		// a patch of sun, and beside it in the shade the spectrum a glass edge throws: a short bowed streak, red to violet
		// across its width, its colours blurred into each other, fading at both ends
		light = u.sun * lamp * 0.9;
		let b = uv - vec2f(hs.x * 1.25, 0.0);
		let bow = u.bow * (b.y * b.y) / max(hs.y, 0.01);
		let across = (b.x - bow) / u.band + 0.5;
		let ends = 1.0 - smoothstep(hs.y * 0.1, hs.y * 0.75, abs(b.y + hs.y * 0.1));
		let inside = smoothstep(-0.25, 0.12, across) * (1.0 - smoothstep(0.88, 1.25, across));
		var spec = spectrum(clamp(across, 0.0, 1.0));
		spec = mix(vec3f(dot(spec, vec3f(0.3, 0.55, 0.15))), spec, 1.25);
		light += max(spec, vec3f(0.0)) * inside * ends * 2.6;
	}

	// the wall: plaster grain, darker toward the floor and the corners, lit by the light it gets
	let plaster = (gnoise(p * 60.0) - 0.5) * 0.5 + (gnoise(p * 190.0) - 0.5) * 0.35;
	let fall = 1.0 - 0.28 * smoothstep(0.2, 1.1, p.y) - 0.18 * smoothstep(0.35, 0.9, length(vec2f(p.x - 0.5 * aspect, p.y - 0.45)));
	let albedo = u.wall * (1.0 + plaster * 0.06);
	let qc = vec2f(p.x - 0.5 * aspect, 0.5 - p.y);
	let open = mix(1.0 - u.quiet.w, 1.0, quietOpen(qc, u.quiet));
	var col = albedo * (u.ambient * fall + light * u.exposure * open);
	col = 1.0 - exp(-col * 1.35);
	col += (hash33(vec3f(px, floor(u.time * 24.0))).x - 0.5) * u.grain;
	return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

/**
 * Starts the light on an element: a canvas inside it (its first).
 *
 * @param {HTMLElement} el The element.
 * @param {import('./sun-wall.js').SunWallConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function sunWall(el, config) {
	const o = sunSettings(config);
	const start = frameNow();
	const { stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		alpha: false,
		still: o.speed <= 0,
		fps: SLOW_FPS, // slow motion: every other frame of a 60 Hz screen is as smooth to the eye
		setup({ set }) {
			set({
				mode: o.modeIndex,
				wall: parseColor(o.wall),
				sun: parseColor(o.sun),
				exposure: o.exposure,
				ambient: o.ambient,
				angle: o.angle,
				slats: Math.max(2, o.slats),
				open: o.open,
				soft: o.soft,
				size: o.size,
				band: o.band,
				bow: o.bow,
				drift: o.drift,
				rate: o.rate,
				grain: o.grain,
				seed: o.seed,
			});
		},
		resize({ set }) {
			const w = Math.max(1, el.clientWidth);
			const h = Math.max(1, el.clientHeight);
			set({ patchAt: [o.patch[0] * (w / h), o.patch[1]], quiet: quietUniform(config.quiet, w / h) });
		},
		frame({ set }, now) {
			set({ time: ((now - start) / 1000) * Math.max(0, o.speed) });
		},
	});
	return stop;
}
