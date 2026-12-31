/**
 * @module @arraypress/effects-astro/glyphs.gpu
 *
 * Text characters on the GPU, for effects that draw in character cells: the
 * strip of glyphs ./glyphs.js draws, as a texture, and the shader piece that
 * picks one by brightness. An effect lists the strip among its textures as
 * `glyphs: 'linear'` and keeps the count in a uniform of its own.
 */

import { gpuImage } from './gpu-texture.js';
import { glyphStrip } from './glyphs.js';

/**
 * Draws a set of glyphs and puts them on the GPU, with the `font` loaded
 * first (a font that can't be is passed over for the browser's own).
 *
 * @param {import('./gpu.js').Gpu} gpu The device.
 * @param {string} glyphs The characters, darkest first (a key of GLYPH_SETS, or the characters themselves).
 * @param {{ cell?: number, aspect?: number, font?: string }} [options] As `glyphStrip` takes them.
 * @returns {Promise<import('./gpu-texture.js').Picture & { count: number }>} The strip, and how many glyphs it holds.
 */
export async function gpuGlyphs(gpu, glyphs, options = {}) {
	if (options.font) await document.fonts?.load(`48px ${options.font}`, glyphs).catch(() => {});
	const { canvas, count } = glyphStrip(glyphs, options);
	return { ...(await gpuImage(gpu, canvas)), count };
}

/**
 * WGSL: `glyph(cellUv, level, count)`, how much of a point in a cell
 * (`cellUv`, 0–1 from its top left) the glyph for a brightness `level` (0–1)
 * covers, of a strip of `count`. Reads the texture `glyphs`.
 */
export const WGSL_GLYPHS = `
fn glyph(cellUv: vec2f, level: f32, count: f32) -> f32 {
	let index = floor(clamp(level, 0.0, 1.0) * (count - 1.0) + 0.5);
	// kept off the cell's sides, so no neighbour bleeds in
	let inside = clamp(cellUv, vec2f(0.02), vec2f(0.98));
	return textureSampleLevel(glyphs, glyphsSampler, vec2f((index + inside.x) / count, inside.y), 0.0).a;
}
`;
