// The GIF writer, read back by a small reader of its own: every pixel, every delay, the loop and the clear ground.
import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeGif, paletteOf } from '../src/runtime/export/gif.js';

/** Reads a GIF: its frames' pixels as `0xrrggbb` or -1, and what goes with them. */
function read(b) {
	const u16 = (i) => b[i] | (b[i + 1] << 8), width = u16(6), height = u16(8), size = 2 << (b[10] & 7);
	const table = Array.from({ length: size }, (_, i) => (b[13 + i * 3] << 16) | (b[14 + i * 3] << 8) | b[15 + i * 3]), frames = [];
	let p = 13 + size * 3, loop = null, gce = null;
	assert.equal(String.fromCharCode(...b.slice(0, 6)), 'GIF89a');
	const blocks = () => { const out = []; while (b[p]) { out.push(...b.slice(p + 1, p + 1 + b[p])); p += b[p] + 1; } p++; return out; };
	while (b[p] !== 0x3b) {
		if (b[p] === 0x21 && b[p + 1] === 0xff) { p += 14; loop = u16(p + 2); blocks(); continue; }
		if (b[p] === 0x21 && b[p + 1] === 0xf9) { gce = { dispose: (b[p + 3] >> 2) & 7, clear: b[p + 3] & 1 ? b[p + 6] : -1, ms: u16(p + 4) * 10 }; p += 8; continue; }
		assert.equal(b[p], 0x2c);
		p += 10;
		const bits = b[p++], data = blocks(), clear = 1 << bits, out = [];
		let dict = [], w = bits + 1, held = 0, n = 0, at = 0, prev = null;
		const reset = () => { dict = Array.from({ length: clear + 2 }, (_, i) => [i]); w = bits + 1; prev = null; };
		for (;;) {
			while (n < w) { assert.ok(at < data.length, 'the data ends with its end code'); held |= data[at++] << n; n += 8; }
			const code = held & ((1 << w) - 1);
			held >>>= w; n -= w;
			if (code === clear) { reset(); continue; }
			if (code === clear + 1) break;
			const run = dict[code] ?? [...prev, prev[0]];
			for (const v of run) out.push(v);
			if (prev && dict.length < 4096) { dict.push([...prev, run[0]]); if (dict.length === 1 << w && w < 12) w++; }
			prev = run;
		}
		assert.equal(at, data.length, 'nothing after the end code');
		frames.push({ ...gce, pixels: out.map((i) => (i === gce.clear ? -1 : table[i])) });
	}
	return { width, height, loop, frames };
}
const rgba = (colors, alpha = () => 255) => Uint8ClampedArray.from(colors.flatMap((c, i) => [c >> 16, (c >> 8) & 255, c & 255, alpha(i)]));
/** The same numbers every run. */
const noise = (seed) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

test('every pixel comes back, through a table that fills and starts again', () => {
	for (const [count, w, h] of [[2, 8, 8], [3, 40, 30], [7, 160, 120], [60, 200, 160], [256, 220, 180]]) {
		const next = noise(count), pal = Array.from({ length: count }, (_, i) => (i * 65793 + i * 37) & 0xffffff), px = Array.from({ length: w * h }, (_, i) => (i < count ? pal[i] : pal[Math.floor(next() * count)]));
		const got = read(encodeGif({ width: w, height: h, frames: [{ data: rgba(px), ms: 100 }] }));
		assert.deepEqual([got.width, got.height, got.loop, got.frames.length], [w, h, null, 1]);
		assert.deepEqual(got.frames[0].pixels, px, `${count} colours`);
	}
});

test('flat pictures of every size end where they should', () => {
	for (let n = 1; n < 400; n++) { const px = Array.from({ length: n }, (_, i) => (i % 7 === 3 ? 0xff0000 : 0x101010)); assert.deepEqual(read(encodeGif({ width: n, height: 1, frames: [{ data: rgba(px), ms: 50 }] })).frames[0].pixels, px, `${n} px`); }
});

test('the loop, the delays, and the same picture twice running held once', () => {
	const a = rgba(Array(16).fill(0xffffff)), b = rgba(Array(16).fill(0x112233)), o = { width: 4, height: 4, frames: [{ data: a, ms: 1900 }, { data: b, ms: 120 }, { data: a, ms: 240 }, { data: a, ms: 60 }] };
	const got = read(encodeGif(o));
	assert.equal(got.loop, 0);
	assert.deepEqual(got.frames.map((f) => f.ms), [1900, 120, 300]);
	assert.deepEqual(got.frames.map((f) => f.pixels[0]), [0xffffff, 0x112233, 0xffffff]);
	assert.equal(got.frames[0].dispose, 1);
	assert.equal(read(encodeGif({ ...o, loop: 3 })).loop, 2, 'played, then started again twice');
	assert.equal(read(encodeGif({ ...o, loop: 1 })).loop, null, 'played once');
});

test('a clear ground: each frame is wiped, a soft edge is laid on the matte or keeps its colour', () => {
	const px = [0xffffff, 0xffffff, 0xffffff, 0xffffff], alpha = (i) => [255, 200, 100, 0][i], frames = [{ data: rgba(px, alpha), ms: 100 }, { data: rgba(px), ms: 100 }];
	const on = read(encodeGif({ width: 2, height: 2, frames, matte: [0, 0, 0] }));
	assert.deepEqual(on.frames[0].pixels, [0xffffff, 0xc8c8c8, -1, -1]);
	assert.equal(on.frames[0].dispose, 2);
	assert.deepEqual(read(encodeGif({ width: 2, height: 2, frames })).frames[0].pixels, [0xffffff, 0xffffff, -1, -1]);
});

test('more than 256 colours: none far from its own, and the commonest kept', () => {
	const px = Array.from({ length: 128 * 128 }, (_, i) => (i < 9000 ? 0x0a141e : ((i % 128) * 2 << 16) | (Math.floor(i / 128) * 2 << 8) | 90)), got = read(encodeGif({ width: 128, height: 128, frames: [{ data: rgba(px), ms: 100 }] })).frames[0].pixels;
	const far = (a, b) => Math.hypot(...[16, 8, 0].map((s) => ((a >> s) & 255) - ((b >> s) & 255)));
	assert.ok(new Set(got).size <= 256);
	assert.ok(Math.max(...px.map((c, i) => far(c, got[i]))) < 24);
	assert.equal(got[100], 0x0a141e);
	assert.equal(paletteOf(new Map([[1, 5], [2, 1]]), 255).palette.length, 2);
});
