/**
 * @module @arraypress/effects-astro/fluted-glass.gpu
 *
 * A pane of fluted glass over soft blooms of colour (./fluted-glass.js),
 * drawn with WebGPU: the same settings, the same picture. The settings, the
 * colours and the way the main bloom follows the pointer are that file's;
 * here are the shader and what feeds it.
 *
 * The flute geometry and its highlight are adapted from shaders.com's
 * FlutedGlass component (MIT, © 2026 Shader Effects Inc.; see LICENSE).
 */

import { createGpuStage } from './gpu-stage.js';
import { flutedSettings, flutedBlooms, flutedPointer } from './fluted-glass.js';
import { WGSL_NOISE } from './wgsl.js';
import { parseColor } from './color.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	ptr: 'vec2f', // the main bloom, 0–1 from the bottom left
	ground: 'vec3f',
	bloom: 'array<vec3f, 3>',
	strength: 'f32',
	ribDir: 'vec2f',
	frequency: 'f32',
	softness: 'f32',
	refraction: 'f32',
	dispersion: 'f32',
	highlight: 'f32',
};

/** The fragment shader, in WGSL. */
const SHADER = `
${WGSL_NOISE}

// What is behind the glass: the ground and three soft blooms.
fn behind(uv: vec2f) -> vec3f {
	let aspect = vec2f(u.res.x / u.res.y, 1.0);
	let a = (uv - u.ptr) * aspect;
	let b = (uv - vec2f(0.3 + 0.2 * sin(u.time * 0.13), 0.65 + 0.15 * cos(u.time * 0.11))) * aspect;
	let c = (uv - vec2f(0.8 + 0.12 * cos(u.time * 0.09), 0.2 + 0.12 * sin(u.time * 0.15))) * aspect;
	let wa = exp(-dot(a, a) * 11.0) * 0.8;
	let wb = exp(-dot(b, b) * 6.0) * 0.35;
	let wc = exp(-dot(c, c) * 7.0) * 0.3;
	var col = u.ground;
	col = mix(col, u.bloom[0], clamp(wa * u.strength, 0.0, 1.0));
	col = mix(col, u.bloom[1], clamp(wb * u.strength, 0.0, 1.0));
	col = mix(col, u.bloom[2], clamp(wc * u.strength, 0.0, 1.0));
	// Soft shadows drifting through, so the white is never flat and the
	// flutes have something to bend.
	col *= 1.0 - 0.14 * smoothstep(0.35, 0.8, noise(uv * vec2f(2.2, 1.6) + u.time * 0.03));
	col *= 1.0 - 0.06 * smoothstep(0.5, 0.9, noise(uv * 5.0 - u.time * 0.05 + 3.0));
	return col;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// Heights from the bottom, as the blooms and the flutes' slant are measured.
	let frag = vec2f(pos.x, u.res.y - pos.y);
	let uv = frag / u.res;
	let aspect = u.res.x / u.res.y;
	// Across the flutes, in a square frame centred on the canvas.
	let centred = vec2f((uv.x - 0.5) * aspect, uv.y - 0.5);
	let across = dot(centred, u.ribDir);
	let cell = (fract(across * u.frequency) - 0.5) * 2.0;
	// The flute's slope: near flat across the middle, steep at the seams.
	let slope = sign(cell) * pow(max(abs(cell), 1e-4), mix(8.0, 3.0, u.softness));
	let shift = -slope * u.refraction * 0.5 / u.frequency;
	let bend = vec2f(shift * u.ribDir.x / aspect, shift * u.ribDir.y);
	let refracted = uv + bend;
	let split = bend * u.dispersion * 0.5;
	var col = vec3f(behind(refracted + split).r, behind(refracted).g, behind(refracted - split).b);
	// A glossy highlight: Blinn over the flute's slope, stronger where it turns away.
	let nz = sqrt(1.0 - min(slope * slope, 1.0));
	let nDotH = max(slope * sin(0.2618) + nz * cos(0.2618), 0.0);
	let fresnel = 0.04 + 0.96 * pow(1.0 - nz, 5.0);
	col += pow(nDotH, 24.0) * fresnel * u.highlight * 3.0 + pow(nDotH, 160.0) * u.highlight * 0.25;
	col += (hash(frag + fract(u.time)) - 0.5) * 0.012;
	return vec4f(col, 1.0);
}
`;

/**
 * Starts fluted glass on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {import('./fluted-glass.js').FlutedGlassConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function flutedGlass(el, config) {
	const o = flutedSettings(config);
	let bloom = flutedBlooms(config);
	const start = frameNow();
	const following = flutedPointer(el);
	/**
	 * Where the main bloom is: worked out on the first frame, then as time passes.
	 *
	 * @type {[number, number] | null}
	 */
	let ptr = null;

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		alpha: false,
		setup({ set }) {
			set({
				ribDir: o.ribDir,
				ground: parseColor(o.ground),
				strength: o.strength,
				refraction: o.refraction,
				dispersion: o.dispersion,
				softness: o.softness,
				highlight: o.highlight,
			});
		},
		resize({ set, canvas }) {
			// Flutes across the longer side, measured in the square frame the shader works in.
			const longer = Math.max(canvas.width, canvas.height) / canvas.height;
			set({ frequency: o.frequency / longer });
		},
		frame({ set, still }, now, dt) {
			const time = (now - start) / 1000;
			if (!ptr || dt > 0) ptr = following(time, still);
			set({ time, ptr, bloom });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		bloom = flutedBlooms({ colors: next.colors });
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
