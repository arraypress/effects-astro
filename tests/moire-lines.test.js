import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fansIn, turnsAt, fanAt, moireColors, moireStill, MOIRE_DEFAULTS } from '../src/runtime/moire-lines.js';

const view = { aspect: 0.8, height: 500 };

test('by default each fan aims at the middle, and turns there', () => {
	const at = fansIn({}, 0.8);
	const turns = turnsAt({ drift: 0 }, 0.8, 0);
	at.forEach((f, i) => assert.ok(Math.abs(turns[i] - Math.atan2(-f.y, -f.x)) < 1e-9));
	// so the middle of the canvas is on each fan's middle line, brightest
	assert.ok(fanAt({ drift: 0, glow: 1, fade: 0 }, 0, 0, 0, view) > 0.9);
});

test('a line, then the gap: coverage across the fan where the lines are far apart', () => {
	const c = { drift: 0, glow: 0, fade: 0, lines: 40, spread: 40, width: 1.2 };
	let hi = 0;
	let lo = 1;
	for (let x = -0.1; x <= 0.1; x += 0.0005) {
		const v = fanAt(c, 0, x, 0, view);
		hi = Math.max(hi, v);
		lo = Math.min(lo, v);
	}
	assert.ok(hi > 0.95 && lo < 0.02, `${hi} ${lo}`);
});

test('lines closer than a couple of pixels blend to their average, not noise', () => {
	const c = { drift: 0, glow: 0, fade: 0, lines: 4000, spread: 40, width: 1 };
	const vs = [];
	for (let x = -0.01; x <= 0.01; x += 0.0003) vs.push(fanAt(c, 0, x, 0, view));
	assert.ok(Math.max(...vs) - Math.min(...vs) < 0.05);
});

test('the fans sway opposite ways, a few degrees, and come back each loop', () => {
	const a = turnsAt({ drift: 3 }, 0.8, 0);
	const b = turnsAt({ drift: 3 }, 0.8, 2);
	assert.ok(b[0] - a[0] > 0 && b[1] - a[1] < 0);
	const c = turnsAt({ drift: 3, loop: 20 }, 0.8, 20);
	a.forEach((v, i) => assert.ok(Math.abs(c[i] - v) < 1e-9));
});

test('a fan never turns further than its drift from its aim, whatever the seed or time (it stays on the canvas)', () => {
	const aims = turnsAt({ drift: 0 }, 0.8, 0);
	for (const seed of [0, 3.05, 6.15, 8.89, 99])
		for (let t = 0; t < 600; t += 7.3)
			turnsAt({ drift: 4, seed }, 0.8, t).forEach((v, i) => assert.ok(Math.abs(v - aims[i]) <= (4 * Math.PI) / 180 + 1e-9, `seed ${seed}, ${t} s`));
});

test('nothing outside a fan', () => {
	assert.equal(fanAt({ spread: 10, fade: 0 }, 0, 0.35, -0.45, view), 0);
});

test('three colours, and a CSS-only still: a conic layer a fan over the ground', () => {
	assert.equal(moireColors({}).length, 3);
	const css = moireStill({ background: '#020202' });
	assert.equal(css.match(/repeating-conic-gradient/g)?.length, MOIRE_DEFAULTS.fans.length);
	assert.match(css, /, #020202$/);
	assert.doesNotMatch(css, /url\(|NaN/);
});
