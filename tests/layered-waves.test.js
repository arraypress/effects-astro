import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_INKS, edgeAt, layerColors, sheetsIn, sunsIn, wavesStill, wavesStillSvg } from '../src/runtime/layered-waves.js';

const INKS = ['#111133', '#224488', '#66aaaa', '#bbddbb', '#ffeecc'];
/** The colours a sheet shows, by number. */
const shown = (s, n) => [0, ...s.ends].map((_, k) => (((s.ink + s.next * k) % n) + n) % n);

test('no sheet starts with a colour the one behind it shows, and no two stripes that touch match', () => {
	for (let seed = 0; seed < 40; seed++) for (const stripes of [1, 2, 3, 4]) {
		const sheets = sheetsIn({ colors: INKS, stripes, seed }, 0.8);
		sheets.forEach((s, i) => {
			const own = shown(s, INKS.length);
			own.slice(1).forEach((c, k) => assert.notEqual(c, own[k]));
			if (i) assert.ok(!shown(sheets[i - 1], INKS.length).includes(s.ink), `seed ${seed}, ${stripes} stripes, sheet ${s.n}`);
		});
	}
});

test('with too few colours for that, a sheet still never starts as the one behind it ends', () => {
	const sheets = sheetsIn({ colors: INKS.slice(0, 3), stripes: 3, seed: 4 }, 0.8);
	sheets.slice(1).forEach((s, i) => assert.notEqual(s.ink, shown(sheets[i], 3).at(-1)));
});

test('the sheets cover the canvas to its corners, whatever its shape and however they run', () => {
	for (const aspect of [0.5, 0.8, 1.78, 2.6]) for (const angle of [-40, 0, 14, 60]) for (const swell of [0, 1, 2]) {
		const c = { angle, swell, seed: 3 };
		const sheets = sheetsIn(c, aspect);
		const r = (angle * Math.PI) / 180;
		for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, y]) => [(x * aspect) / 2, y / 2])) {
			const along = x * Math.cos(r) + y * Math.sin(r);
			const down = -x * Math.sin(r) + y * Math.cos(r);
			assert.ok(edgeAt(c, sheets[0], along).y < down, `aspect ${aspect}, angle ${angle}, swell ${swell}: the back sheet reaches ${x}, ${y}`);
		}
	}
});

test('an edge’s slope is its slope, and it repeats exactly every loop', () => {
	const c = { loop: 25, seed: 7 };
	for (const s of sheetsIn(c, 0.8)) {
		const h = 1e-5;
		const slope = (edgeAt(c, s, 0.2 + h, 4).y - edgeAt(c, s, 0.2 - h, 4).y) / (2 * h);
		assert.ok(Math.abs(slope - edgeAt(c, s, 0.2, 4).slope) < 1e-4);
		assert.ok(Math.abs(edgeAt(c, s, 0.2, 0).y - edgeAt(c, s, 0.2, 25).y) < 1e-9);
		assert.notEqual(edgeAt(c, s, 0.2, 0).y, edgeAt(c, s, 0.2, 6).y);
	}
});

test('suns are part sunk, clear of the middle, and no two alike: never a pair of eyes', () => {
	for (let seed = 0; seed < 60; seed++) {
		const c = { suns: 3, seed };
		const suns = sunsIn(c, 0.8);
		const sheets = sheetsIn(c, 0.8);
		suns.forEach((sun, i) => {
			const edge = edgeAt(c, sheets.find((s) => s.n === sun.sheet), sun.x).y;
			assert.ok(sun.y + sun.r > edge && sun.y < edge, `seed ${seed}: sunk, but not by half`);
			assert.ok(Math.abs(sun.x) > 0.15 && Math.abs(sun.y) > 0.1, `seed ${seed}: on the words`);
			suns.slice(0, i).forEach((other) => assert.ok(Math.max(sun.r, other.r) / Math.min(sun.r, other.r) > 1.08, `seed ${seed}: of a size`));
		});
	}
	assert.deepEqual(sunsIn({ suns: 0 }, 0.8), []);
});

test('two to six colours, and stills with nothing to load', () => {
	assert.equal(layerColors({ colors: ['#123456'] }).length, 2);
	assert.equal(layerColors({ colors: Array(9).fill('#123456') }).length, MAX_INKS);
	const svg = wavesStillSvg({ colors: INKS, suns: 2 });
	assert.match(svg, /^<svg [^>]*>.*<\/svg>$/);
	assert.doesNotMatch(svg, /url\(|href|NaN|undefined/);
	assert.match(svg, /<circle/);
	const css = wavesStill({ colors: INKS, angle: 20 });
	assert.match(css, /^linear-gradient\(200deg, #/);
	assert.doesNotMatch(css, /NaN|undefined/);
});
