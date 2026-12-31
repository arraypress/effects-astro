import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWater, waterMesh, bodyOf, blownStill, blownStillSvg, WATER_DROPS, WATER_HEIGHT } from '../src/runtime/blown-water.js';

/** The geometry of some water. */
const meshOf = (water, fine) => {
	let out = new Float32Array(4096);
	const count = waterMesh(water, (size) => {
		if (size > out.length) { const more = new Float32Array(size); more.set(out); out = more; }
		return out;
	}, fine);
	return { count, floats: out.subarray(0, count * 5) };
};
const run = (water, seconds) => { for (let i = 0; i < seconds * 60; i++) water.step(1 / 60); return water; };

test('the same settings give the same water; another seed gives other water', () => {
	const of = (seed) => meshOf(run(createWater({ seed }, 0.8), 2)).floats;
	assert.deepEqual(of(3), of(3));
	assert.notDeepEqual(of(3), of(4));
});

test('it opens with water on screen, on the edges asked for', () => {
	const both = createWater({}, 0.8);
	assert.equal(both.height, WATER_HEIGHT);
	assert.ok(both.drops.some((p) => p.x > 0 && p.x < both.width));
	assert.deepEqual(both.pools.map((p) => p.edge), [0, 1]);
	assert.ok(run(createWater({ edges: 'top' }, 0.8), 1).drops.every((p) => p.edge === 0));
	assert.ok(run(createWater({ edges: 'bottom' }, 0.8), 1).drops.every((p) => p.edge === 1));
});

test('the middle stays clear: nothing passes its reach, however hard it blows', () => {
	for (const c of [{}, { flow: 1, wind: 1 }, { reach: 0.12, scale: 1.6 }, { reach: 0.4, flow: 1 }]) {
		const water = createWater(c, 0.8);
		// a drop thrown by a splash may graze it by its own width at the least reach
		const most = Math.max(92 / water.height, c.reach ?? 0.23) + 0.045;
		for (let i = 0; i < 600; i++) {
			water.step(1 / 60);
			for (const p of water.drops) assert.ok((p.d + p.show) / water.height <= most, `${JSON.stringify(c)}: ${(p.d + p.show) / water.height}`);
			for (const pool of water.pools) assert.ok(Math.max(...pool.h) / water.height <= most, 'a pool');
		}
	}
});

test('the drops are kept to a number, and blown off the end', () => {
	const water = createWater({ flow: 1, wind: 1, scale: 0.4 }, 2);
	for (let i = 0; i < 300; i++) {
		water.step(1 / 60);
		assert.ok(water.drops.length <= WATER_DROPS + 20);
		assert.ok(water.drops.every((p) => Number.isFinite(p.x) && Number.isFinite(p.d) && Number.isFinite(p.r) && p.x - p.len - p.r * 3 <= water.width));
	}
});

test('a stalled page moves the water on in small steps, not one leap', () => {
	const a = createWater({ seed: 2 }, 0.8);
	a.step(1);
	assert.ok(a.drops.every((p) => Number.isFinite(p.x)));
	assert.ok(a.drops.length > 0);
});

test('a body runs from its head to a point, and a drop that has not moved is round', () => {
	const water = createWater({ seed: 1 }, 0.8);
	const p = water.drops.filter((d) => d.len > 60)[0];
	const w = [];
	bodyOf(p, 20, (x, d, dx, dd, half) => { w.push(half); assert.ok(Math.abs(Math.hypot(dx, dd) - 1) < 1e-9); });
	assert.ok(Math.abs(w[0] / p.show - 1) < 0.35, 'as wide as the drop at its head');
	assert.equal(w.at(-1), 0);
	const still = { ...p, len: 0, path: [], vx: 0, vd: 0 };
	const round = [];
	bodyOf(still, 20, (x, d, dx, dd, half) => round.push([p.x - x, half]));
	for (const [along, half] of round) assert.ok(Math.abs(Math.hypot(along, half) - p.show) < p.show * 0.08, `${along}, ${half}`);
});

test('the geometry is whole triangles of finite numbers, fewer where it is drawn small', () => {
	const water = createWater({}, 0.8);
	const { count, floats } = meshOf(water, 1);
	assert.equal(count % 3, 0);
	assert.ok(floats.every(Number.isFinite));
	assert.ok(meshOf(water, 6).count < count);
});

test('stills: a CSS band an edge with no picture in it, and a small SVG', () => {
	const css = blownStill({ color: '#f0c', background: '#000' });
	assert.doesNotMatch(css, /url\(|data:/);
	assert.equal(css.match(/linear-gradient/g).length, 2);
	assert.equal(blownStill({ edges: 'top' }).match(/linear-gradient/g).length, 1);
	const svg = blownStillSvg({ color: '#c8ff00', scale: 1.6 }, 0.8);
	assert.match(svg, /^<svg viewBox="0 0 360 450"/);
	assert.match(svg, /fill="#c8ff00"/);
	assert.doesNotMatch(svg, /NaN|Infinity|style=/);
	assert.ok(svg.length < 4000, String(svg.length));
	// a card's: its biggest drops only
	for (let seed = 0; seed < 40; seed++) assert.ok(blownStillSvg({ scale: 1.6, seed }, 0.8, 10).length < 1500);
	assert.match(blownStillSvg({ flip: true }, 0.8), /transform="matrix\(-1/);
});
