/**
 * @module @arraypress/effects-astro/shader-backgrounds/band-lens.gpu
 *
 * Band lens: a flowing two-colour field seen through a grid of lens cells about a
 * hundred times wider than they are tall, which smears it into tall,
 * uneven streaks with bright refracted edges. Plumb, never rotated:
 * light falling, not a swipe.
 */

import { SHADER_BACKGROUND_WGSL } from './common.gpu.js';

/** The band lens shader background: its fragment shader (WGSL) and the settings it reads. */
export const BAND_LENS = {
	uniforms: { time: 'f32', colors: 'array<vec3f, 4>', intensity: 'f32' },
	shader: `${SHADER_BACKGROUND_WGSL}
/* One cell of the lens grid. Tiling with fract() puts every fragment in
   its own cell, then the sphere equation gives the warp for that cell. */
fn bandLens(p: vec2f, spacingX: f32, spacingY: f32, radiusSq: f32) -> vec2f {
	let c = vec2f(
		fract(p.x / spacingX + 0.5) * spacingX - spacingX * 0.5,
		fract(p.y / spacingY + 0.5) * spacingY - spacingY * 0.5,
	);
	let sp = radiusSq - c.x * c.x - c.y * c.y;
	let amount = smoothstep(-0.1, 0.05, sp);
	let lens = sqrt(max(sp, -sp * 0.1) / 0.3);
	let warp = mix(1.0, lens, amount);
	/* the second part is the vertical smear */
	return vec2f(p.x + c.x * warp - c.x, p.y * warp);
}

/* Smooth flowing scalar in 0-1, from three interfering directional waves.
   Cheaper and far smoother than fbm, which is what keeps the streaks clean
   instead of grainy. */
fn flowField(uv: vec2f, t: f32) -> f32 {
	let d1 = vec2f(cos(1.31), sin(1.31));
	let d2 = vec2f(cos(4.02), sin(4.02));
	/* Time terms are negated relative to the obvious reading: the field
	   drifts right-to-left. Flip the signs on the two t terms to reverse
	   it — that is the only thing controlling travel direction. */
	let a = dot(uv, d1) + sin(dot(uv, d2) * 2.1 - t) * 0.30 - t * 0.20;
	let b = dot(uv, d2.yx) + cos(dot(uv, d1.yx) * 1.9 + t * 0.80) * 0.25;
	var v = sin(a * 1.5) * 0.5 + 0.5;
	v += cos(b * 1.2) * 1.3;
	v += sin(dot(uv, d1 + d2) * 2.4 - t * 3.5) * 1.2;
	return smoothstep(0.0, 4.12, v);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	/* Aspect-correct, origin-centred — matches the reference's framing. */
	let p = (fromBottom(pos) * 2.0 - u.res) / u.res.y;
	let t = u.time * 0.30;

	/* Deliberately NOT rotated. The beams are plumb — the reference sets
	   no rotation uniform, and tilting them reads as a swipe rather than
	   as light falling. The irregularity comes from the flow field, not
	   from any angle. */
	let scale = 3.7;
	let warped = bandLens(p * scale, 1.0, 0.01, 0.41 * 0.41);
	let g = flowField(warped / scale, t * 0.8);

	/* Two-stop ramp: accent into the page tone. A third colour would mud
	   the streaks — the reference ships two for the same reason. */
	let col = mix(u.colors[1], u.colors[0], g);

	/* ALPHA carries the streaks, never a darkened colour (see the note on
	   mesh-gradient). Squared so dim areas fall to fully transparent and
	   the page black shows through between beams. */
	return premultiply(col, g * g * u.intensity);
}
`,
};
