import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeBrowser, fakeElement, settle } from './fake-gpu.js';

// The page asks for its device once, so this file's order matters: each test starts from what the last one left. The
// runner gives each file a page of its own.

test('without WebGPU nothing is thrown, the canvas goes and the still stays; with it, a lost device is replaced; lost over and over, it gives up', async () => {
	fakeBrowser({ off: true });
	const { createGpuStage } = await import('../src/runtime/gpu-stage.js');
	const { getGpu, hasGpu } = await import('../src/runtime/gpu.js');
	const { holdFrames } = await import('../src/runtime/loop.js');
	const shader = '@fragment fn fs() -> @location(0) vec4f { return vec4f(u.res, 0.0, 1.0); }';
	assert.equal(hasGpu(), false);
	const bare = fakeElement();
	const none = createGpuStage(bare, { shader });
	assert.equal(none.stage, null);
	assert.equal(bare.canvas, null);
	none.stop();

	const seen = fakeBrowser();
	const el = fakeElement();
	let setups = 0;
	let cleaned = 0;
	const { stop } = createGpuStage(el, { shader, setup: () => { setups++; return () => cleaned++; } });
	const hold = holdFrames(el, { ratio: 1 });
	await settle();
	hold.seek(0);
	assert.equal(seen.draws.length, 1);
	const first = await getGpu();
	seen.devices[0].lose();
	await settle();
	const second = await getGpu();
	assert.notEqual(second, first);
	assert.equal(first.lost, true);
	assert.deepEqual([setups, cleaned], [2, 1]);
	hold.seek(20);
	assert.ok(seen.draws.length > 1, 'drawing again on the new one');
	for (let i = 1; i < 5; i++) {
		seen.devices[i]?.lose();
		await settle();
	}
	assert.equal(seen.devices.length, 4, 'three losses are forgiven');
	assert.equal(await getGpu(), null);
	assert.equal(el.canvas, null);
	assert.equal(seen.live.size, 0);
	assert.equal(setups, cleaned);
	stop();
	hold.release();
});
