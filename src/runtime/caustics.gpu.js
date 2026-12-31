/**
 * @module @arraypress/effects-astro/caustics.gpu
 *
 * Sunlight through rippling water onto a pool floor (./caustics.js), drawn
 * with WebGPU: the same settings, the same picture. The tones and the
 * pointer's disturbance are that file's; here are the shader and what feeds it.
 */

import { createGpuStage } from './gpu-stage.js';
import { causticTones, causticPointer, CAUSTIC_DENSITY, CAUSTIC_TILES, CAUSTIC_START } from './caustics.js';
import { WGSL_NOISE, WGSL_OKLAB, WGSL_QUIET } from './wgsl.js';
import { parseColor, toOklab } from './color.js';
import { quietUniform } from './glsl.js';
import { canHover, isMobileGpu } from './device.js';
import { watchColors } from './mount.js';

export { causticTones } from './caustics.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	density: 'f32',
	tiles: 'f32',
	intensity: 'f32',
	ptr: 'vec4f', // where the pointer is (centred, in heights, y up), how present it is and how stirred the water is
	floor: 'vec3f',
	deep: 'vec3f',
	back: 'vec3f',
	light: 'vec3f',
	quiet: 'vec4f',
};

/** The fragment shader, in WGSL. */
const SHADER = `
${WGSL_NOISE}
${WGSL_QUIET}
${WGSL_OKLAB}

// One net of light: the gap between the nearest and second-nearest of a
// field of drifting points (0 on a seam), measured from three points
// \`split\` apart, for red, green and blue.
fn seams(p: vec2f, split: vec2f, t: f32) -> vec3f {
	let i = floor(p);
	let f = fract(p);
	var f1 = vec3f(8.0);
	var f2 = vec3f(8.0);
	for (var y = -1; y <= 1; y++) {
		for (var x = -1; x <= 1; x++) {
			let o = vec2f(f32(x), f32(y));
			let h = vec2f(hash(i + o), hash(i + o + 19.19));
			let c = o + 0.5 + 0.42 * sin(t * (0.6 + 0.5 * h.yx) + 6.2831 * h) - f;
			let r = c + split;
			let b = c - split;
			let d = vec3f(dot(r, r), dot(c, c), dot(b, b));
			f2 = min(f2, max(f1, d));
			f1 = min(f1, d);
		}
	}
	return sqrt(f2) - sqrt(f1);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// Heights from the bottom, as the pointer and the quiet area are measured.
	let frag = vec2f(pos.x, u.res.y - pos.y);
	let uv = frag / u.res;
	let aspect = u.res.x / u.res.y;
	// Centred, in units of the height.
	let q = vec2f((uv.x - 0.5) * aspect, uv.y - 0.5);
	let t = u.time;

	// The pointer: rings running out from it, strongest close by.
	let dp = q - u.ptr.xy;
	let r = length(dp);
	let near = exp(-r * r * 16.0) * u.ptr.z;
	let bend = dp / max(r, 0.05) * sin(r * 36.0 - t * 5.0) * near * (0.4 + u.ptr.w) * 0.022;

	// The swell: a slow warp of noise that bends the light and the floor alike.
	let p = q * u.density;
	let swell = vec2f(noise(p * 0.5 + vec2f(t * 0.11, -t * 0.07)), noise(p * 0.5 + vec2f(4.7 - t * 0.09, 1.3 + t * 0.1))) - 0.5;
	// A finer ripple on it curves each seam.
	let ripple = vec2f(noise(p * 1.7 + vec2f(-t * 0.23, t * 0.17)), noise(p * 1.7 + vec2f(9.2 + t * 0.19, 5.1 - t * 0.21))) - 0.5;
	let w = p + swell * 1.2 + ripple * 0.42 + bend * u.density;

	// Two nets, the second finer, turned and drifting the other way.
	let split = vec2f(0.016, 0.008) * (1.0 + near * 0.5);
	let e1 = seams(w, split, t);
	let w2 = mat2x2f(0.8, -0.6, 0.6, 0.8) * w * 1.45 + vec2f(t * 0.04, 3.1);
	let e2 = seams(w2, split * 1.45, 1.7 - t * 0.8);
	// Lines thicken and thin across the floor.
	let width = 0.6 + 0.7 * noise(p * 0.35 - t * 0.03);
	let l1 = exp(-e1 * 24.0 / width);
	let l2 = exp(-e2 * 30.0 / width);
	let light = (l1 + l2) * 0.5 + l1 * l2 * 1.8;

	// The floor deepens and darkens towards the edges.
	let edge = (uv - 0.5) * vec2f(1.0, 1.15) * 2.0;
	let depth = smoothstep(0.25, 1.5, length(edge));
	let shade = clamp(0.05 + 0.55 * noise(q * 1.1 + t * 0.015) + depth * 0.9, 0.0, 1.0);
	var lab = mix(u.floor, u.deep, shade);
	// The light takes from the floor around the lines, as a lens would.
	lab.x *= 0.9 + 0.16 * light.g;
	if (u.tiles > 0.0) {
		let g = fract((q + swell * 0.05 + bend * 0.6) * u.tiles + 0.5);
		let m = min(g, 1.0 - g);
		let px = u.tiles / u.res.y;
		let grout = 1.0 - smoothstep(0.018, 0.018 + px * 1.5, min(m.x, m.y));
		lab.x -= grout * 0.07;
	}
	lab = mix(lab, u.back, depth * depth * 0.85);
	var col = fromOklab(lab);

	let glow = u.intensity * (1.0 - depth * 0.7) * mix(1.0 - u.quiet.w, 1.0, quietOpen(q, u.quiet)) * (1.0 + near * (0.9 + u.ptr.w));
	let lit = light * glow;
	col += u.light * lit * 0.8;
	// The hottest light runs to white.
	col += max(lit - 0.9, vec3f(0.0)) * mix(u.light, vec3f(1.0), 0.6) * 0.5;
	col += (hash(frag + fract(t)) - 0.5) * 0.01;
	return vec4f(col, 1.0);
}
`;

/**
 * Starts the caustics on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {import('./caustics.js').CausticsConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function caustics(el, config) {
	/**
	 * The tones as the shader takes them: the floor and the water in Oklab, the light in sRGB.
	 *
	 * @param {import('./caustics.js').CausticsConfig} from The settings the tones are worked out from.
	 * @returns {Record<string, number[]>} The settings.
	 */
	const toneSettings = (from) => {
		const { floor, deep, background, light } = causticTones(from);
		return { floor: toOklab(parseColor(floor)), deep: toOklab(parseColor(deep)), back: toOklab(parseColor(background)), light: parseColor(light) };
	};
	let tones = toneSettings(config);
	const speed = config.speed ?? 1;
	const interactive = config.interactive !== false;
	let time = CAUSTIC_START;
	const { ptr, follow } = causticPointer(el);

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		alpha: false,
		scale: isMobileGpu() ? 0.7 : 1,
		still: speed === 0 && !interactive,
		setup({ set }) {
			const scale = Math.max(0.1, config.scale ?? 1);
			set({
				density: CAUSTIC_DENSITY / scale,
				tiles: config.tiles ? CAUSTIC_TILES / scale : 0,
				intensity: config.intensity ?? 1,
			});
		},
		resize({ set, canvas }) {
			set({ quiet: quietUniform(config.quiet, canvas.width / canvas.height) });
		},
		frame({ set, canvas, still }, _now, dt) {
			if (!still) {
				time += dt * speed;
				if (interactive && canHover()) follow(canvas.width / canvas.height, dt);
			}
			set({ time, ptr: [ptr.x, ptr.y, ptr.on, ptr.stir], ...tones });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		tones = toneSettings({ colors: next.colors, background: config.background });
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
