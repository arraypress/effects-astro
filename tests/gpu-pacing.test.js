import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frameGate, stageGate, adaptiveShare, SLOW_FPS } from '../src/runtime/pacing.js';
import * as stage from '../src/runtime/stage.js';

/** Tells an adaptive share of `n` frames; returns the shares it changed to. */
const run = (quality, n, dt) => { const out = []; for (let i = 0; i < n; i++) if (quality.note(typeof dt === 'function' ? dt(quality) : dt)) out.push(+quality.share().toFixed(3)); return out; };

test('both stages keep the same time: the WebGL one passes on the same gate', () => {
	assert.equal(stage.frameGate, frameGate);
	assert.equal(stage.SLOW_FPS, SLOW_FPS);
});

test('no cap, no gate; two capped stages in a row take turns', () => {
	assert.equal(stageGate(0), null);
	assert.equal(stageGate(undefined), null);
	const [a, b] = [stageGate(30), stageGate(30)];
	for (let i = 0; i < 60; i++) assert.notEqual(a(1 / 60) > 0, b(1 / 60) > 0);
});

test('a smooth page keeps the full resolution', () => {
	assert.deepEqual(run(adaptiveShare(), 600, 1 / 60), []);
});

test('slow frames that a lower resolution helps: it steps down until they are not, never under half', () => {
	// the time falls with the pixels drawn
	assert.deepEqual(run(adaptiveShare(), 600, (q) => 0.03 * q.share() ** 2), [0.8]);
	const heavy = run(adaptiveShare(), 1200, (q) => 0.2 * q.share() ** 2);
	assert.deepEqual(heavy.slice(0, 3), [0.8, 0.64, 0.512]);
	assert.ok(heavy.every((share) => share >= 0.5));
});

test('slow frames that it does not help (a 30 Hz screen): the step is taken back, and it stops trying', () => {
	const quality = adaptiveShare();
	assert.deepEqual(run(quality, 1200, 1 / 30), [0.8, 1]);
	assert.equal(quality.share(), 1);
});
