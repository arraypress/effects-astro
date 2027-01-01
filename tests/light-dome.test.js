import { test } from 'node:test';
import assert from 'node:assert/strict';
import { domeColors, domeIn, domeLights, domeStill } from '../src/runtime/light-dome.js';

test('the lights are spread evenly over the half sphere', () => {
	const n = 4000;
	const at = domeLights(n, 3);
	assert.equal(at.length, n * 4);
	// equal slices of height hold equal areas of a sphere, and so equal numbers, in every quarter of it
	const counts = Array(40).fill(0);
	for (let i = 0; i < n; i++) {
		const [angle, height, a, b] = at.subarray(i * 4, i * 4 + 4);
		assert.ok(height > 0 && height < 1 && a >= 0 && a <= 1 && b >= 0 && b <= 1);
		counts[Math.floor(height * 10) * 4 + Math.min(3, Math.floor((angle / (2 * Math.PI)) * 4))]++;
	}
	assert.ok(Math.min(...counts) > 90 && Math.max(...counts) < 110, counts.join(' '));
});

test('a seed deals other chances, not other places', () => {
	const [a, b] = [domeLights(50, 1), domeLights(50, 2)];
	assert.equal(a[4], b[4]);
	assert.equal(a[5], b[5]);
	assert.notEqual(a[6], b[6]);
});

test('on a narrow canvas the dome is held to its width', () => {
	assert.ok(Math.abs(domeIn({ radius: 0.7, spread: 0.6 }, 0.5).r - 0.3) < 1e-9);
	assert.ok(Math.abs(domeIn({ radius: 0.7, spread: 0.6 }, 2).r - 0.7) < 1e-9);
	assert.ok(Math.abs(domeIn({ ground: 0.9 }, 1).y - 0.4) < 1e-9);
});

test('two colours, and a CSS-only still', () => {
	assert.deepEqual(domeColors({ colors: ['#111111', '#222222', '#333333'] }), ['#111111', '#333333']);
	const css = domeStill({ background: '#050302', horizon: 0.02 });
	assert.doesNotMatch(css, /url\(|NaN|undefined/);
	assert.match(css, /, #050302$/);
});
