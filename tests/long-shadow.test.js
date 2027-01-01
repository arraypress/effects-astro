import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shadowAngleAt, shadowStill, SHADOW_DEFAULTS } from '../src/runtime/long-shadow.js';

test('it starts at its angle, going on up, and repeats exactly', () => {
	for (const angle of [20, 45, 90, 160]) assert.ok(Math.abs(shadowAngleAt({ angle }, 0) - angle) < 1e-4, String(angle));
	assert.ok(shadowAngleAt({}, 0.5) > 45);
	for (const t of [0, 3.3, 11]) assert.ok(Math.abs(shadowAngleAt({ loop: 12 }, t) - shadowAngleAt({ loop: 12 }, t + 12)) < 1e-9);
});

test('it goes as far as the swing each way, and no further', () => {
	const at = Array.from({ length: 400 }, (_, i) => shadowAngleAt({ swing: [30, 120], loop: 10 }, i / 40));
	assert.ok(Math.min(...at) >= 30 && Math.min(...at) < 31);
	assert.ok(Math.max(...at) <= 120 && Math.max(...at) > 119);
	// either way round, and one that doesn't swing
	assert.equal(shadowAngleAt({ swing: [120, 30] }, 2), shadowAngleAt({ swing: [30, 120] }, 2));
	assert.equal(shadowAngleAt({ swing: [70, 70] }, 5), 70);
});

test('the still is the ground', () => {
	assert.equal(shadowStill({ background: '#123456' }), '#123456');
	assert.equal(shadowStill(), SHADOW_DEFAULTS.background);
});
