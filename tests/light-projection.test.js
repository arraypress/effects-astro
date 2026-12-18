import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beamAt, cellAt, projectionStill, STUTTER, PROJECTION_DEFAULTS } from '../src/runtime/light-projection.js';

test('one cycle repeats exactly, and the grid drifts one row in it', () => {
	const c = { loop: 8, seed: 0.3 };
	for (const t of [0, 1.7, 5.2]) assert.deepEqual(beamAt(c, t), beamAt(c, t + 8));
	const at = { aspect: 0.8 };
	const a = cellAt(c, 0.4, 0.4, { ...at, phase: 0 });
	const b = cellAt(c, 0.4, 0.4, { ...at, phase: 0.999999 });
	assert.equal(a.row - b.row, 1);
	assert.ok(Math.abs(a.v - b.v) < 1e-5);
});

test('steady but for the stutter, which flicker sets', () => {
	const c = { loop: 10, seed: 0, flicker: 1 };
	assert.equal(beamAt(c, 2).on, 1);
	const [off] = STUTTER;
	assert.ok(beamAt(c, ((off[0] + off[1]) / 2) * 10).on < 0.2);
	assert.equal(beamAt({ ...c, flicker: 0 }, ((off[0] + off[1]) / 2) * 10).on, 1);
});

test('square cells, `tiles` across the width; nearer surfaces push the grid aside', () => {
	const c = { tiles: 8 };
	assert.equal(cellAt(c, 0.99, 0, { aspect: 0.8 }).col, 7);
	assert.equal(cellAt(c, 0, 0.99, { aspect: 0.8 }).row, 9);
	const flat = cellAt(c, 0.5, 0.5, { aspect: 0.8, depth: PROJECTION_DEFAULTS.cut });
	const near = cellAt(c, 0.5, 0.5, { aspect: 0.8, depth: 0.95 });
	assert.ok(near.col * 1 + near.u > flat.col + flat.u);
	assert.equal(cellAt({ ...c, bend: 0 }, 0.5, 0.5, { aspect: 0.8, depth: 0.95 }).u, flat.u);
});

test('the still is the photo, dimmed', () => {
	const css = projectionStill({ photo: '/p.webp' });
	assert.match(css, /^linear-gradient\(rgba\(0,0,0,0\.\d+\)/);
	assert.match(css, /url\("\/p\.webp"\)$/);
});
