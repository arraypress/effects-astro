/**
 * @module @arraypress/effects-astro/shader-backgrounds/mesh-gradient.gpu
 *
 * Mesh gradient: four colour spots on their own orbits, warped by noise and pulled
 * through a slow vortex, blended by inverse distance so no spot has an
 * edge, and finished with fine grain (which also stops the big ramps
 * banding). Coverage rides in the alpha and the colour keeps its chroma,
 * so it is a pastel tint on a light page and a deep pool on a dark one.
 */

import { SHADER_BACKGROUND_WGSL } from './common.gpu.js';

/** The mesh gradient shader background: its fragment shader (WGSL) and the settings it reads. */
export const MESH_GRADIENT = {
	uniforms: { time: 'f32', colors: 'array<vec3f, 4>', intensity: 'f32', mouse: 'vec2f' },
	shader: `${SHADER_BACKGROUND_WGSL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let uv = fromBottom(pos) / u.res;
	let wide = vec2f(u.res.x / u.res.y, 1.0);
	var p = (uv - 0.5) * wide;
	let t = u.time * 0.12;

	/* Organic distortion — warp the sampling point by two decorrelated
	   fbm fields so the spots deform instead of sliding rigidly. */
	let w = vec2f(fbm(p * 1.3 + vec2f(t, -t * 0.7)), fbm(p * 1.3 + vec2f(-t * 0.6, t * 0.9) + 4.2));
	p += (w - 0.5) * 0.6;

	/* Slow vortex, oscillating so it never settles. */
	p = swirl(p, 0.85 * sin(t * 0.35));
	p += (u.mouse - 0.5) * wide * 0.10;

	/* Four spots, each on its own orbit. */
	let s1 = vec2f(sin(t * 0.90) * 0.44, cos(t * 0.70) * 0.32);
	let s2 = vec2f(cos(t * 0.60 + 2.0) * 0.48, sin(t * 0.80 + 1.0) * 0.36);
	let s3 = vec2f(sin(t * 0.50 + 4.0) * 0.42, cos(t * 0.90 + 3.0) * 0.40);
	let s4 = vec2f(cos(t * 0.75 + 5.0) * 0.38, sin(t * 0.55 + 2.5) * 0.30);

	/* Inverse-distance weighting: every pixel is a blend of ALL four,
	   weighted by proximity. The +.05 floor stops the weight blowing up
	   at a spot centre (which would punch a hard dot). */
	let w1 = 1.0 / (dot(p - s1, p - s1) + 0.05);
	let w2 = 1.0 / (dot(p - s2, p - s2) + 0.05);
	let w3 = 1.0 / (dot(p - s3, p - s3) + 0.05);
	let w4 = 1.0 / (dot(p - s4, p - s4) + 0.05);
	let sum = w1 + w2 + w3 + w4;
	let col = (u.colors[0] * w1 + u.colors[1] * w2 + u.colors[2] * w3 + u.colors[3] * w4) / sum;

	/* COVERAGE — the load-bearing term. The weights above are normalised,
	   so the hue blend alone returns a fully-saturated colour at EVERY
	   pixel; left there it floods the page and swallows any text on top.
	   This density field breaks it into soft pools with the page showing
	   through between them, which is what a gradient mesh on a real site
	   actually looks like. */
	let cover = smoothstep(0.30, 0.78, fbm(p * 1.15 + vec2f(t * 0.5, -t * 0.35) + 2.7));

	/* Radial falloff so the wash melts out rather than ending flat. */
	let vig = 1.0 - smoothstep(0.15, 0.95, length((uv - 0.5) * wide));

	/* Fine grain — dithers the gradient (big smooth ramps band badly on
	   8-bit displays) and adds the paper texture. */
	let g = hash(uv * u.res * 0.65 + fract(u.time * 0.35) * vec2f(19.0, 37.0));

	/* The mask drives ALPHA ONLY; the colour keeps full chroma.
	   This is the whole trick, and getting it wrong is why washes look
	   dirty: the browser composites this canvas over the page as
	   col*a + page*(1-a). Multiplying the COLOUR by the mask (the
	   obvious move) darkens it toward black while alpha drops too, so
	   over a light page you composite a dark colour at partial alpha —
	   i.e. grey mud. Keep the colour saturated, mask the alpha, and the
	   same shader gives a pastel tint on white and a deep pool on black
	   with no per-mode branching. */
	let mask = cover * vig * (1.0 + (g - 0.5) * 0.4);
	return premultiply(col, mask * u.intensity);
}
`,
};
