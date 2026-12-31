import type { Gpu } from './gpu.js';
import type { Picture } from './texture.js';

/** The character sets, each ordered from empty to full. */
export const GLYPH_SETS: {
	data: string;
	ascii: string;
	bars: string;
	blocks: string;
	binary: string;
	boxes: string;
};

/** Draws glyphs (a GLYPH_SETS key, or the characters, darkest first) and puts them on the GPU, the `font` loaded first. `cell`, `aspect` and `font` are `glyphStrip`'s; `count` is how many glyphs it holds. */
export function gpuGlyphs(gpu: Gpu, glyphs: string, options?: { cell?: number; aspect?: number; font?: string }): Promise<Picture & { count: number }>;

/** WGSL: `glyph(cellUv, level, count) -> f32`, a glyph's coverage at a point in its cell (0–1 from the top left), by brightness; reads the texture `glyphs`. */
export const WGSL_GLYPHS: string;
