/**
 * @module @arraypress/effects-astro/shader-backgrounds/silk.gpu
 *
 * Silk: flowing folds like a sheet of silk: fbm warped by fbm warped by fbm
 * (after Inigo Quilez's domain warping), where the warp fields themselves
 * flow, so the folds travel across the frame rather than churning in
 * place, with a sheen on the crests and a calmer middle for a headline.
 */

import { SHADER_BACKGROUND_WGSL } from './common.gpu.js';

/** The silk shader background: its fragment shader (WGSL) and the settings it reads. */
export const SILK = {
	uniforms: { time: 'f32', colors: 'array<vec3f, 4>', intensity: 'f32', mouse: 'vec2f' },
	shader: `${SHADER_BACKGROUND_WGSL}
/* Three octaves, not fbm's five: silk is BROAD soft folds. The extra
   octaves are what turned the first draft into marbled smoke. */
fn fbm3(point: vec2f) -> f32 {
	var p = point;
	var v = 0.0;
	var a = 0.5;
	for (var i = 0; i < 3; i++) { v += a * vnoise(p); p *= 2.03; a *= 0.5; }
	return v;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let uv = fromBottom(pos) / u.res;
	let ar = u.res.x / u.res.y;
	let wide = vec2f(ar, 1.0);
	var p = (uv - 0.5) * wide * 0.95;
	let t = u.time * 0.05;

	/* Slow drift of the whole sheet, plus a gentle cursor pull. */
	p = rot(p, t * 0.30);
	p += (u.mouse - 0.5) * wide * 0.20;

	/* Two warp fields that flow at different rates and in different
	   directions — the folds move because THESE move. */
	let q = vec2f(fbm3(p + vec2f(t * 0.90, t * 0.30)),
	              fbm3(p + vec2f(5.2, 1.3) - vec2f(t * 0.60, t * 0.80)));
	let r = vec2f(fbm3(p + 2.1 * q + vec2f(1.7, 9.2) + vec2f(t * 0.45, -t * 0.25)),
	              fbm3(p + 2.1 * q + vec2f(8.3, 2.8) - vec2f(t * 0.30, t * 0.50)));
	let f = fbm3(p + 2.3 * r);

	/* Colour: depth (the fourth -> the second) by the folded field, cooler body (the third) where
	   the first warp is strong, accent (the first) on the high ridges. */
	/* fbm3 lives in ~.25-.65, so every threshold is centred there. */
	var col = mix(u.colors[3], u.colors[1], smoothstep(0.25, 0.55, f));
	col = mix(col, u.colors[2], smoothstep(0.20, 0.55, dot(q, q)));
	col = mix(col, u.colors[0], smoothstep(0.40, 0.64, r.y));

	/* Sheen: a soft, wide highlight along the fold crests. */
	let sheen = pow(clamp(1.0 - abs(f - 0.52) * 3.0, 0.0, 1.0), 2.0);
	col += u.colors[0] * sheen * 0.25;

	/* Coverage: a sheet, not pools — the troughs keep a FLOOR of the deep
	   colour (the fourth) rather than going see-through, which is what made the
	   first drafts read as faint smudges on the page. Radial falloff melts
	   the outer edge; a copy-safe dip keeps the centre (where hero text
	   sits) calmer; grain dithers the ramps. */
	let vig = 1.0 - smoothstep(0.45, 1.35, length((uv - 0.5) * wide));
	let copy = mix(0.7, 1.0, smoothstep(0.05, 0.5, length((uv - vec2f(0.5, 0.52)) * vec2f(ar * 0.55, 1.0))));
	let g = hash(uv * u.res * 0.65 + fract(u.time * 0.35) * vec2f(19.0, 37.0));
	let mask = clamp(0.42 + smoothstep(0.28, 0.6, f) * 0.58 + sheen * 0.3, 0.0, 1.0) * vig * copy * (1.0 + (g - 0.5) * 0.3);
	return premultiply(col, mask * u.intensity);
}
`,
};
