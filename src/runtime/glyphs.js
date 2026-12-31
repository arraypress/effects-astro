/**
 * @module @arraypress/effects-astro/glyphs
 *
 * Text characters on the GPU, for effects that draw in character cells: the
 * strip of glyphs, darkest first, as a texture, and the shader piece that
 * picks one by brightness. An effect lists the strip among its textures as
 * `glyphs: 'linear'` and keeps the count in a uniform of its own.
 */

import { gpuImage } from './texture.js';

/**
 * The character sets, each ordered from empty to full. Block and bar
 * characters are drawn by the canvas from the system's monospace font,
 * which on every current system includes them.
 */
export const GLYPH_SETS = {
	/**
	 * A data readout drawn as shapes, not type: empty, a low line, a hollow
	 * bar, a solid bar, so a streak fades out through outlines and then
	 * underscores at its ends. Crisp, and the same on every system.
	 */
	data: ' _▯▮',
	/** Classic ASCII art. */
	ascii: ' .:-=+*#%@',
	/** Vertical bars filling from the left, and a solid block: a data readout. */
	bars: ' ·▏▎▍▌▋▊▉█',
	/** Shade blocks. */
	blocks: ' ░▒▓█',
	/** Ones and noughts. */
	binary: ' 01',
	/** Hollow and solid boxes, like a terminal missing its glyphs. */
	boxes: ' ·▫□▢▣■',
};

/**
 * Draws a set of glyphs as a strip: one row, one glyph a cell, each centred
 * and sized to fill the cell's height, white on clear.
 *
 * @param {string} glyphs The characters, darkest first (a key of GLYPH_SETS, or the characters themselves).
 * @param {object} [options]
 * @param {number} [options.cell=48] Each glyph's cell height in pixels.
 * @param {number} [options.aspect=0.6] A cell's width over its height.
 * @param {string} [options.font='ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'] The font family.
 * @returns {{ canvas: HTMLCanvasElement, count: number }} The strip and how many glyphs it holds.
 */
function glyphStrip(glyphs, { cell = 48, aspect = 0.6, font = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' } = {}) {
	const chars = [...(GLYPH_SETS[/** @type {keyof typeof GLYPH_SETS} */ (glyphs)] ?? glyphs)];
	const width = Math.round(cell * aspect);
	const canvas = document.createElement('canvas');
	canvas.width = width * chars.length;
	canvas.height = cell;
	const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
	ctx.fillStyle = '#fff';
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.font = `${Math.round(cell * 0.92)}px ${font}`;
	if (glyphs === 'data') {
		// Drawn as rectangles: a solid bar nearly the cell's height (rows of
		// them touch), and a smaller hollow one in a fine line.
		const line = Math.max(2, cell * 0.08);
		chars.forEach((ch, i) => {
			const [w, h] = ch === '▮' ? [width * 0.6, cell * 0.94] : [width * 0.62, cell * 0.76];
			const x = (i + 0.5) * width - w / 2;
			const y = (cell - h) / 2;
			if (ch === '_') {
				ctx.fillRect(x, cell * 0.97 - line, w, line);
			} else if (ch === '▯') {
				ctx.fillRect(x, y, w, line);
				ctx.fillRect(x, y + h - line, w, line);
				ctx.fillRect(x, y, line, h);
				ctx.fillRect(x + w - line, y, line, h);
			} else if (ch === '▮') {
				ctx.fillRect(x, y, w, h);
			}
		});
	} else {
		chars.forEach((ch, i) => ctx.fillText(ch, (i + 0.5) * width, cell * 0.52));
	}
	return { canvas, count: chars.length };
}

/**
 * Draws a set of glyphs and puts them on the GPU, with the `font` loaded
 * first (a font that can't be is passed over for the browser's own).
 *
 * @param {import('./gpu.js').Gpu} gpu The device.
 * @param {string} glyphs The characters, darkest first (a key of GLYPH_SETS, or the characters themselves).
 * @param {{ cell?: number, aspect?: number, font?: string }} [options] As `glyphStrip` takes them.
 * @returns {Promise<import('./texture.js').Picture & { count: number }>} The strip, and how many glyphs it holds.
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
