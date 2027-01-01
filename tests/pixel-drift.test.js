import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockSizes, brokenAt, driftStill } from '../src/runtime/pixel-drift.js';

test('each block is half the one before, within its limits', () => {
	assert.deepEqual(blockSizes({ blocks: 10, splits: 3 }), [1 / 10, 1 / 20, 1 / 40]);
	assert.equal(blockSizes({ splits: 99 }).length, 6);
	assert.equal(blockSizes({ blocks: 0 })[0], 1 / 2);
});

test('the patches drift, and the cycle repeats exactly', () => {
	const c = { loop: 9, seed: 3 };
	for (const t of [0, 2.2, 7]) assert.ok(Math.abs(brokenAt(c, 0.3, 0.6, t) - brokenAt(c, 0.3, 0.6, t + 9)) < 1e-9);
	assert.notEqual(brokenAt(c, 0.3, 0.6, 0), brokenAt(c, 0.3, 0.6, 2));
});

test('part of the picture is always sharp and part always broken; `amount` sets how much', () => {
	const share = (amount, t) => {
		let n = 0;
		for (let i = 0; i < 400; i++) n += brokenAt({ amount }, (i % 20) / 20, Math.floor(i / 20) / 16, t) > 0.3;
		return n / 400;
	};
	for (const t of [0, 4, 8, 12]) {
		assert.ok(share(0.45, t) > 0.1 && share(0.45, t) < 0.9, String(share(0.45, t)));
		assert.ok(share(0.8, t) > share(0.3, t));
	}
	assert.equal(brokenAt({ amount: 0 }, 0.5, 0.5, 0) <= 0.5, true);
});

test('the still is the photo', () => assert.equal(driftStill({ src: '/p.webp' }), 'center / cover no-repeat url("/p.webp")'));
