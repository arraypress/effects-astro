/**
 * @module @arraypress/effects-astro/shader-backgrounds/grain-gradient.gpu
 *
 * Grain gradient: the grainy-gradient poster look. Three large, soft
 * lights sweep slow loops round the copy through deep shadow, stretched
 * along their paths, folded by a broad warp, merging and parting: one in
 * the accent, one in the fourth colour and one drifting between the two,
 * with the lifted third glinting where they gather. Colour runs from the
 * deep second colour up through the lights' own, blended in Oklab.
 *
 * The grain is dither, not static: each pixel's place on that ramp is
 * jittered by fine triangular noise, a new frame twelve times a second
 * whatever the `speed`, so the lights' edges dissolve into specks of
 * colour, heaviest in the shadows as film grain is. The middle stays
 * darker and calmer for the copy. With `interactive`, the pointer pushes
 * the field aside and lights it where it rests. `intensity` sets how much
 * light there is.
 *
 * Dithering the ramp position is Paper's grain-gradient technique
 * (paper-design/shaders, Apache-2.0); the field and ramp are this
 * package's own. The grain hash is Dave Hoskins' "Hash without Sine" (MIT).
 */

import { SHADER_BACKGROUND_WGSL } from './common.gpu.js';
import { WGSL_OKLAB } from '../wgsl.js';

/** The grain gradient shader background: its fragment shader (WGSL) and the settings it reads. */
export const GRAIN_GRADIENT = {
	uniforms: { time: 'f32', clock: 'f32', colors: 'array<vec3f, 4>', intensity: 'f32', mouse: 'vec2f', pointer: 'f32' },
	shader: `${SHADER_BACKGROUND_WGSL}
${WGSL_OKLAB}
/* A hash fine enough for per-pixel grain (Dave Hoskins' Hash without Sine): the shared one streaks at pixel scale. */
fn grain(p: vec2f) -> f32 {
	var p3 = fract(p.xyx * 0.1031);
	p3 += dot(p3, p3.yzx + 33.33);
	return fract((p3.x + p3.y) * p3.z);
}
/* One light: a soft glow on a slow loop round the middle, stretched along
   its path so it sweeps; k sets its size. */
fn light(q: vec2f, th: f32, k: f32, w: f32) -> f32 {
	let c = vec2f(0.64, 0.4) * (1.0 + 0.18 * sin(th * 1.7 + w)) * vec2f(cos(th), sin(th));
	let v = rot(q - c, -th) * vec2f(1.0, 2.2);
	return exp(-dot(v, v) * k);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let frag = fromBottom(pos);
	let uv = frag / u.res;
	let wide = vec2f(u.res.x / u.res.y, 1.0);
	let at = (uv - 0.5) * wide;
	let t = u.time * 0.12 + 8.0;

	/* The pointer: a soft lens that pushes the field away from it. */
	let d = at - (u.mouse - 0.5) * wide;
	let near = exp(-dot(d, d) * 5.0) * u.pointer;
	let p = at - d * 0.35 * near;

	/* One broad warp, so the lights fold and morph as they sweep. */
	let w = vec2f(vnoise(p * 1.6 + vec2f(t * 0.5, -t * 0.3)), vnoise(p * 1.6 + vec2f(5.3 - t * 0.4, 1.7 + t * 0.25))) - 0.5;
	let q = p + w * 0.55;

	/* Three lights looping round the copy: two opposite each other, so
	   the frame stays balanced, and one the other way that meets, merges
	   with and parts from each. One in the accent, one in the fourth
	   colour, and one drifting between the two; where they gather, the
	   lifted third glints. Colours are blended in Oklab. */
	let th = t * 0.8;
	let l1 = light(q, th, 3.6, 0.0);
	let l2 = light(q, th + 3.14 + 0.7 * sin(t * 0.37), 4.2, 2.0);
	let l3 = light(q, 2.0 - t * 0.6, 5.0, 4.0);
	var s = l1 + l2 + l3;
	let between = 0.5 + 0.5 * sin(t * 0.45);
	let w1 = l1 * l1 + l3 * l3 * (1.0 - between);
	let w4 = l2 * l2 + l3 * l3 * between;
	let body = (toOklab(u.colors[0]) * w1 + toOklab(u.colors[3]) * w4) / max(w1 + w4, 1e-4);
	/* Calmer in the middle, for the copy; brighter towards the pointer. */
	let mid = exp(-dot(at * vec2f(0.8, 1.4), at * vec2f(0.8, 1.4)) * 4.0);
	s *= 1.0 - 0.62 * mid;
	s += 0.3 * near;
	s *= 0.75 + 0.25 * u.intensity;

	/* Dither: triangular noise, a new frame twelve times a second whatever
	   the speed, moves each pixel along the ramp; wider in the shadows, as
	   film grain is, and a little calmer behind the copy. */
	let frame = floor(u.clock * 12.0);
	let px = frag + fract(frame * 0.618) * vec2f(173.0, 311.0);
	let g = grain(px) + grain(px + vec2f(41.0, 289.0)) - 1.0;
	let sd = s + g * (0.09 + 0.28 * (1.0 - clamp(s, 0.0, 1.0))) * (1.0 - 0.35 * mid);

	/* The ramp: the deep colour, then the lights' own, then the glint. */
	let lab = mix(toOklab(u.colors[1]), body, smoothstep(0.2, 0.8, sd));
	var col = fromOklab(mix(lab, toOklab(u.colors[2]), smoothstep(0.9, 1.7, sd) * 0.85));
	/* A light film grain over the colour. */
	col *= 1.0 + g * 0.06;

	/* Alpha follows the light, so the shadows let the page through. */
	return premultiply(col, smoothstep(0.18, 0.6, sd) * min(u.intensity, 1.0));
}
`,
};
