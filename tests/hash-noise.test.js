import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WGSL_HASH33, WGSL_GRADIENT_NOISE, WGSL_NOISE_FIELD } from '../src/runtime/wgsl.js';
import { hash33, grad, gnoise, noiseField } from '../src/runtime/hash-noise.js';

test('the WGSL declares what its JS twins compute', () => {
	assert.match(WGSL_HASH33, /fn hash33\(p: vec3f\) -> vec3f/);
	assert.match(WGSL_GRADIENT_NOISE, /fn grad\(p: vec2f\) -> vec2f[\s\S]*fn gnoise\(p: vec2f\) -> f32/);
	assert.match(WGSL_NOISE_FIELD, /fn noiseField\(p: vec2f, evo: f32, wt: f32\) -> f32/);
});

test('hash33 and grad stay in range and spread, the same for the same input', () => {
	const hs = [];
	for (let i = 0; i < 400; i++) {
		const h = hash33(i * 0.37, i * 1.91 - 50, i % 7);
		assert.ok(h.every((v) => v >= 0 && v < 1));
		hs.push(h[0]);
		const g = grad(i - 200, (i * 13) % 97);
		assert.ok(g.every((v) => v >= -1 && v <= 1));
	}
	const mean = hs.reduce((a, b) => a + b, 0) / hs.length;
	assert.ok(Math.abs(mean - 0.5) < 0.06, `mean ${mean}`);
	assert.deepEqual(hash33(1, 2, 3), hash33(1, 2, 3));
	// large lattice values (a card's offset plus a long-running drift) still spread, as on the GPU
	assert.ok(new Set(Array.from({ length: 50 }, (_, i) => grad(9000 + i, 4000)[0].toFixed(3))).size > 40);
});

test('gnoise is 0.5 on the lattice, smooth and 0–1 between; noiseField moves with both clocks', () => {
	for (let x = -3; x <= 3; x++) assert.ok(Math.abs(gnoise(x, 2) - 0.5) < 1e-12);
	for (let x = -2; x < 2; x += 0.13) {
		const v = gnoise(x, 0.7);
		assert.ok(v >= 0 && v <= 1);
		assert.ok(Math.abs(gnoise(x + 1e-4, 0.7) - v) < 1e-3, 'continuous');
	}
	const v = noiseField(0.3, 0.7, 2, 4);
	assert.ok(v > 0 && v < 1);
	assert.notEqual(noiseField(0.3, 0.7, 3, 4), v);
	assert.notEqual(noiseField(0.3, 0.7, 2, 9), v);
});
