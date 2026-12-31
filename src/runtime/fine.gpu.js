/**
 * @module @arraypress/effects-astro/fine.gpu
 *
 * Nearly whole floats in a texture every device can draw into: each number
 * is kept as two half floats, the nearest half and what that left out. One
 * half alone rounds to about three figures, which a slope taken from it
 * shows as steps; a polished surface shows them most.
 *
 * They are read cell by cell and blended in the shader (`fineAt`): a sampler
 * blends half floats too coarsely to be worth keeping the rest.
 */

/** What a texture of fine numbers is kept in: two of them a pixel, as `finePack` lays them out. */
export const FINE_FORMAT = 'rgba16float';

/**
 * WGSL for a texture of fine numbers, two a pixel.
 *
 * - `finePack(v: vec2f) -> vec4f`: two numbers as a pass writes them.
 * - `fineCell(kept: texture_2d<f32>, cell: vec2i) -> vec2f`: the numbers at
 *   a pixel; past the edge, the edge's own.
 * - `fineAt(kept: texture_2d<f32>, uv: vec2f) -> vec2f`: the numbers at a
 *   point (0–1 across and along the rows), blended from the four pixels round it.
 */
export const WGSL_FINE = `
fn finePack(v: vec2f) -> vec4f {
	let near = unpack2x16float(pack2x16float(v));
	return vec4f(near, v - near);
}

fn fineCell(kept: texture_2d<f32>, cell: vec2i) -> vec2f {
	let v = textureLoad(kept, clamp(cell, vec2i(0), vec2i(textureDimensions(kept)) - 1), 0);
	return v.xy + v.zw;
}

fn fineAt(kept: texture_2d<f32>, uv: vec2f) -> vec2f {
	let at = uv * vec2f(textureDimensions(kept)) - 0.5;
	let cell = vec2i(floor(at));
	let part = fract(at);
	let low = mix(fineCell(kept, cell), fineCell(kept, cell + vec2i(1, 0)), part.x);
	let high = mix(fineCell(kept, cell + vec2i(0, 1)), fineCell(kept, cell + vec2i(1, 1)), part.x);
	return mix(low, high, part.y);
}
`;
