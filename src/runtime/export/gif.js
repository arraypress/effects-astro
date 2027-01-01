/**
 * @module @arraypress/effects-astro/export/gif
 *
 * A looping GIF, written here: a frame's pixels and how long each is held.
 * A picture of 256 colours or fewer keeps every one exactly; one of more
 * is brought down to the 256 that miss it least. A GIF's pixel is there or
 * it is not, so a soft edge on a clear ground is blended onto `matte`, the
 * colour it is likely to sit on, or dropped.
 */
import { drawSvg } from './raster.js';

/** The colour number of a pixel that is not there. */
const CLEAR = -1;

/**
 * A frame's pixels as colour numbers (`0xrrggbb`, or `CLEAR`).
 *
 * @param {Uint8ClampedArray | Uint8Array} data RGBA.
 * @param {number[] | undefined} matte What a soft pixel is laid on.
 * @returns {Int32Array}
 */
function colorsOf(data, matte) {
	const out = new Int32Array(data.length / 4);
	for (let i = 0, p = 0; p < data.length; i++, p += 4) {
		const a = data[p + 3];
		if (a < 128) out[i] = CLEAR;
		else if (a === 255 || !matte) out[i] = (data[p] << 16) | (data[p + 1] << 8) | data[p + 2];
		else {
			const on = (/** @type {number} */ k) => Math.round((data[p + k] * a + matte[k] * (255 - a)) / 255);
			out[i] = (on(0) << 16) | (on(1) << 8) | on(2);
		}
	}
	return out;
}

/** @typedef {{ colors: number[], mean: number[], axis: number, miss: number }} Box Colours that share one entry: their mean, the channel they differ in most, and by how much in all. */

/**
 * A box of colours, measured.
 *
 * @param {number[]} colors
 * @param {Map<number, number>} counts How many pixels have each.
 * @returns {Box}
 */
function boxOf(colors, counts) {
	const sum = [0, 0, 0], square = [0, 0, 0];
	let n = 0;
	for (const c of colors) {
		const w = counts.get(c) ?? 0;
		n += w;
		for (let k = 0; k < 3; k++) { const v = (c >> (16 - 8 * k)) & 255; sum[k] += v * w; square[k] += v * v * w; }
	}
	const miss = sum.map((s, k) => square[k] - (s * s) / n), axis = miss.indexOf(Math.max(...miss));
	return { colors, mean: sum.map((s) => s / n), axis, miss: colors.length > 1 ? miss[axis] : 0 };
}

/**
 * At most `most` colours for the ones counted, and which each becomes: all of them while they fit, else boxes of them,
 * the one that misses its colours by the most split at its mean until there are enough.
 *
 * @param {Map<number, number>} counts How many pixels have each colour.
 * @param {number} most
 * @returns {{ palette: number[], index: Map<number, number> }}
 */
export function paletteOf(counts, most) {
	const all = [...counts.keys()];
	if (all.length <= most) return { palette: all, index: new Map(all.map((c, i) => [c, i])) };
	const boxes = [boxOf(all, counts)];
	while (boxes.length < most) {
		const at = boxes.reduce((b, x, i) => (x.miss > boxes[b].miss ? i : b), 0), { colors, mean, axis, miss } = boxes[at];
		if (!(miss > 0)) break;
		const low = (/** @type {number} */ c) => ((c >> (16 - 8 * axis)) & 255) <= mean[axis], a = colors.filter(low), b = colors.filter((c) => !low(c));
		if (!a.length || !b.length) { boxes[at].miss = 0; continue; }
		boxes.splice(at, 1, boxOf(a, counts), boxOf(b, counts));
	}
	const index = new Map();
	boxes.forEach((b, i) => b.colors.forEach((c) => index.set(c, i)));
	return { palette: boxes.map(({ mean: [r, g, b] }) => (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b)), index };
}

/**
 * A GIF's own packing (LZW): the indexes as codes that lengthen as the table of runs seen fills, in blocks of 255 bytes.
 *
 * @param {Uint8Array} pixels
 * @param {number} bits The bits an index takes, at least 2.
 * @returns {number[]} The bytes, from the size byte to the closing zero.
 */
function pack(pixels, bits) {
	const clear = 1 << bits, end = clear + 1, seen = new Uint16Array(4096 * 256), bytes = /** @type {number[]} */ ([]);
	let next = end + 1, width = bits + 1, held = 0, count = 0;
	const put = (/** @type {number} */ code) => { held |= code << count; count += width; while (count >= 8) { bytes.push(held & 255); held >>>= 8; count -= 8; } };
	put(clear);
	let run = pixels[0];
	for (let i = 1; i < pixels.length; i++) {
		const key = (run << 8) | pixels[i], known = seen[key];
		if (known) { run = known; continue; }
		put(run);
		if (next < 4096) {
			if (next === 1 << width) width++;
			seen[key] = next++;
		} else {
			put(clear);
			seen.fill(0);
			next = end + 1;
			width = bits + 1;
		}
		run = pixels[i];
	}
	put(run);
	if (next === 1 << width && width < 12) width++; // the reader has added one more by now
	put(end);
	if (count) bytes.push(held & 255);
	const out = [bits];
	for (let i = 0; i < bytes.length; i += 255) { const block = bytes.slice(i, i + 255); out.push(block.length, ...block); }
	out.push(0);
	return out;
}

/**
 * Frames as an animated GIF.
 *
 * @param {object} o
 * @param {number} o.width Pixels.
 * @param {number} o.height Pixels.
 * @param {{ data: Uint8ClampedArray | Uint8Array, ms: number }[]} o.frames Each frame's RGBA, and how long it is held: a GIF counts in hundredths of a second, and browsers play anything under two of them slowly.
 * @param {number} [o.loop] How many times it plays: 1 plays it once and stays on the last frame. Default 0, for ever.
 * @param {number[]} [o.matte] `[r, g, b]`, 0–255, under the soft edges of a picture on a clear ground. Default none: an edge keeps its own colour.
 * @returns {Uint8Array} The file.
 */
export function encodeGif({ width, height, frames, loop = 0, matte }) {
	const drawn = new Map(frames.map((f) => [f.data, /** @type {Int32Array | null} */ (null)])), counts = new Map();
	let clear = false;
	for (const data of drawn.keys()) {
		const colors = colorsOf(data, matte);
		drawn.set(data, colors);
		for (let i = 0; i < colors.length;) { // by the run: most of a flat drawing is one
			const c = colors[i], from = i;
			while (colors[i] === c) i++;
			if (c === CLEAR) clear = true;
			else counts.set(c, (counts.get(c) ?? 0) + i - from);
		}
	}
	const { palette, index } = paletteOf(counts, clear ? 255 : 256), none = palette.length;
	if (clear) index.set(CLEAR, none);
	const bits = Math.max(1, Math.ceil(Math.log2(none + Number(clear)))), short = (/** @type {number} */ n) => [n & 255, (n >> 8) & 255];
	const packed = new Map([...drawn].map(([data, colors]) => [data, pack(Uint8Array.from(/** @type {Int32Array} */ (colors), (c) => /** @type {number} */ (index.get(c))), Math.max(2, bits))]));
	const parts = /** @type {ArrayLike<number>[]} */ ([
		[...'GIF89a'].map((c) => c.charCodeAt(0)), short(width), short(height), [0xf0 | (bits - 1), 0, 0],
		Array.from({ length: 1 << bits }, (_, i) => palette[i] ?? 0).flatMap((c) => [c >> 16, (c >> 8) & 255, c & 255]),
	]);
	// the file counts the times it starts again, not the times it plays; without a count it plays once
	if (frames.length > 1 && loop !== 1) parts.push([0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1, ...short(Math.max(0, loop - 1)), 0]);
	for (let i = 0; i < frames.length;) {
		const { data } = frames[i];
		let ms = 0;
		while (frames[i]?.data === data) ms += frames[i++].ms; // the same picture twice running is one, held longer
		// on a clear ground a frame is wiped before the next, or the two would show together
		parts.push([0x21, 0xf9, 4, ((clear ? 2 : 1) << 2) | Number(clear), ...short(Math.round(ms / 10)), clear ? none : 0, 0]);
		parts.push([0x2c, 0, 0, 0, 0, ...short(width), ...short(height), 0], /** @type {number[]} */ (packed.get(data)));
	}
	parts.push([0x3b]);
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) { out.set(p, at); at += p.length; }
	return out;
}

/**
 * Drawings as an animated GIF: each SVG drawn once in the browser, however often it is shown.
 *
 * @param {{ svg: string, ms: number }[]} frames Each SVG document's text, and how long it is held.
 * @param {{ width: number, height: number, loop?: number, matte?: number[] }} o See `encodeGif`.
 * @returns {Promise<Blob>} The GIF.
 */
export async function gifOf(frames, { width, height, ...o }) {
	const canvas = document.createElement('canvas'), ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', { willReadFrequently: true })), drawn = new Map();
	for (const { svg } of frames) if (!drawn.has(svg)) {
		await drawSvg(svg, width, height, canvas, 0);
		drawn.set(svg, ctx.getImageData(0, 0, width, height).data);
	}
	return new Blob([/** @type {BlobPart} */ (encodeGif({ width, height, frames: frames.map((f) => ({ data: drawn.get(f.svg), ms: f.ms })), ...o }))], { type: 'image/gif' });
}
