import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeBrowser, fakeElement, settle } from './fake-gpu.js';
import { holdFrames } from '../src/runtime/loop.js';
import { createGpuStage } from '../src/runtime/gpu-stage.js';
import { createPass } from '../src/runtime/gpu-pass.js';
import { createGpuPoints } from '../src/runtime/points.gpu.js';
import { neonSwarm } from '../src/runtime/neon-swarm.gpu.js';

const seen = fakeBrowser();
/** A pass that draws a triangle of its own. */
const SOLID = '@vertex fn vs() {}\n@fragment fn fs() {}';
/** A particle that reads one setting. */
const PARTICLE = 'fn particle(p: vec4f) -> Particle { return Particle(p, u.wide, vec3f(1.0), 1.0); }';

/**
 * Runs a stage for a frame, then stops it.
 *
 * @param {import('../src/runtime/gpu-stage.js').GpuStageOptions} options The stage.
 * @returns {Promise<{ el: any, draws: any[], warnings: string[] }>} What it drew and said, and the element.
 */
async function run(options) {
	seen.draws.length = 0;
	seen.warnings.length = 0;
	const el = fakeElement();
	const hold = holdFrames(el, { ratio: 1 });
	const { stop } = createGpuStage(el, options);
	await hold.ready();
	await settle();
	hold.seek(100);
	const out = { el: { canvas: el.canvas }, draws: [...seen.draws], warnings: [...seen.warnings] };
	stop();
	hold.release();
	assert.equal(seen.live.size, 0, 'everything is freed');
	return out;
}

/** The value of a setting in the buffer a draw read, by its offset in floats. */
const setting = (draw, at) => {
	const { buffer } = draw.group.entries[0].resource;
	return new Float32Array(seen.writes.findLast((w) => w.buffer === buffer).bytes.buffer)[at];
};

test('a stage with depth has a buffer for it, and a pass drawn there says what it does with it', async () => {
	for (const antialias of [false, true]) {
		let solid;
		const options = (depth) => ({
			antialias,
			depth: true,
			async setup({ gpu, keep }) {
				solid = keep(await createPass(gpu, { code: SOLID, depth, cull: 'back', samples: antialias ? 4 : 1 }));
			},
			after: (_stage, _now, _dt, render) => solid.draw(render),
		});
		const good = await run(options('write'));
		assert.deepEqual(good.warnings, []);
		assert.ok(good.draws.length && good.draws.every((d) => d.target.canvas));
		const bad = await run(options(undefined));
		assert.equal(bad.el.canvas, null);
		assert.match(bad.warnings[0], /depth/);
	}
});

test('an effect that cannot run or go on is told, once, after its canvas has gone', async () => {
	/** The canvas each time it was told. */
	const said = [];
	/** @type {any} */
	let el;
	const giveUp = () => said.push(el?.canvas ?? null);
	el = fakeElement();
	createGpuStage(el, { setup: () => false, giveUp });
	await settle();
	assert.deepEqual(said, [null]);
	const { navigator } = globalThis;
	Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });
	el = fakeElement();
	assert.equal(createGpuStage(el, { giveUp }).stage, null);
	assert.deepEqual(said, [null, null]);
	Object.defineProperty(globalThis, 'navigator', { value: navigator, configurable: true, writable: true });
	await run({ setup() {}, giveUp });
	assert.equal(said.length, 2, 'stopping is not giving up');
});

test('points are one draw of squares, or three with the colours apart', async () => {
	let points;
	const options = (data, aberration) => ({
		async setup({ gpu, keep }) {
			points = keep(await createGpuPoints(gpu, { code: PARTICLE, uniforms: { wide: 'f32' } }));
			points.set({ res: [240, 300], wide: 3 });
			points.upload(data);
			assert.equal(points.count(), data.length / 4);
		},
		after: (_stage, _now, _dt, render) => points.draw(render, aberration),
	});
	const whole = await run(options(new Float32Array(20), 0));
	assert.deepEqual(whole.draws.slice(-1).map((d) => [d.vertices, d.instances]), [[4, 5]]);
	const apart = (await run(options(new Float32Array(20), 2))).draws.slice(-3);
	// res (2 floats), shift (1), then channel on the next four
	assert.deepEqual(apart.map((d) => setting(d, 2)), [-2, 0, 2]);
	assert.deepEqual(apart.map((d) => [4, 5, 6].map((at) => setting(d, at))), [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
	assert.equal((await run(options(new Float32Array(0), 0))).draws.length, 0);
});

test('a shape that is ready only after the effect has stopped is dropped', async () => {
	seen.warnings.length = 0;
	const el = fakeElement();
	const stop = neonSwarm(el, { text: 'R', count: 50 });
	await new Promise((resolve) => setTimeout(resolve, 0));
	stop();
	const written = seen.writes.length;
	await settle();
	assert.equal(seen.writes.length, written);
	assert.deepEqual(seen.warnings, []);
	assert.equal(seen.live.size, 0);
});
