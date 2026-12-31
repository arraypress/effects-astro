import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeBrowser, fakeElement, bindingsOf, uniformsOf, settle } from './fake-gpu.js';
import { passCode } from '../src/runtime/pass.js';
import { createStage } from '../src/runtime/stage.js';
import { holdFrames } from '../src/runtime/loop.js';
import { readdirSync } from 'node:fs';
import { repaint } from '../src/runtime/repaint.js';
import { getGpu } from '../src/runtime/gpu.js';
import { gpuBytes, gpuImage } from '../src/runtime/texture.js';

/** Every effect drawn on the stage, each with settings that use all of it, `file` for one of several in a file, and `wake(seen)` for one that sleeps until something happens. A new effect goes in one of the files in ./effects. */
const EFFECTS = Object.assign({}, ...(await Promise.all(readdirSync(new URL('./effects', import.meta.url)).map((file) => import(`./effects/${file}`)))).map((m) => m.default));

/** One page for the file, as its device is asked for once; each test looks only at what it drew itself. */
const seen = fakeBrowser();
/** Forgets what earlier tests drew (what is still alive stays: they should have freed it). */
const afresh = () => {
	for (const list of ['shaders', 'draws', 'writes', 'warnings']) seen[list].length = 0;
	return seen;
};
const effectOf = async (name) => (await import(`../src/runtime/${EFFECTS[name].file ?? name}.js`))[EFFECTS[name].start];

test('a pass declares what it takes: bindings in order, directives first, a vertex shader only when it has none', () => {
	const code = passCode({ code: '// why\ndiagnostic(off, derivative_uniformity);\nfn a() {}\n@fragment fn fs() {}', uniforms: { time: 'f32' }, textures: { photo: 'linear', mask: 'repeat' } });
	assert.deepEqual(bindingsOf(code), [[0, 'u'], [1, 'photo'], [2, 'photoSampler'], [3, 'mask'], [4, 'maskSampler']]);
	assert.ok(code.indexOf('diagnostic') < code.indexOf('struct Uniforms'));
	assert.match(code, /@vertex fn vs/);
	const own = passCode({ code: '@vertex fn vs() {}\n@fragment fn fs() {}' });
	assert.equal(own.match(/@vertex/g).length, 1);
	assert.deepEqual(bindingsOf(passCode({ code: '@fragment fn fs() {}', textures: { last: 'linear' } })), [[0, 'last'], [1, 'lastSampler']]);
});

for (const [name, { config, wake }] of Object.entries(EFFECTS)) {
	test(`${name}: every binding is filled, every setting is set and read, and stopping frees it all`, async () => {
		const seen = afresh();
		const el = fakeElement();
		const hold = holdFrames(el, { ratio: 1 });
		const stop = (await effectOf(name))(el, config);
		if (wake) {
			await settle();
			wake(seen);
		}
		await hold.ready();
		await settle();
		hold.seek(0);
		hold.seek(200);
		assert.deepEqual(seen.warnings, []); // a setting never set warns; a binding never bound gives the effect up
		assert.ok(el.canvas, 'still running');
		assert.ok(seen.draws.some((d) => d.target.canvas), 'the canvas is drawn');
		for (const code of seen.shaders) {
			const { declared, read } = uniformsOf(code);
			assert.deepEqual(read.filter((u) => !declared.includes(u)), [], 'read but not declared');
			assert.deepEqual(declared.filter((u) => u !== 'res' && !read.includes(u)), [], 'declared but not read');
			for (const [, binding] of bindingsOf(code)) assert.ok(new RegExp(`\\b${binding}\\b`).test(code.replace(/@group[^\n]*/g, '')) || /Sampler$/.test(binding), `${binding} is not read`);
		}
		assert.ok(seen.live.size > 0);
		stop();
		assert.equal(seen.live.size, 0);
		hold.release();
	});
}

test('a pass drawn twice in a frame keeps each draw\'s settings: they have a buffer each', async () => {
	const seen = afresh();
	const el = fakeElement();
	const hold = holdFrames(el, { ratio: 1 });
	const stop = (await effectOf('blown-water'))(el, { seed: 1 });
	await settle();
	hold.seek(0);
	const blurs = seen.draws.filter((d) => /u\.tap/.test(d.code));
	assert.equal(blurs.length, 4);
	const buffers = blurs.map((d) => d.group.entries[0].resource.buffer);
	assert.equal(new Set(buffers).size, 4);
	// across and then down: one of the two is always 0
	const taps = buffers.map((b) => new Float32Array(seen.writes.filter((w) => w.buffer === b).at(-1).bytes.buffer).slice(0, 2));
	assert.deepEqual(taps.map((t) => t.map((v) => Math.sign(v)).join()), ['1,0', '0,1', '1,0', '0,1']);
	// what has not changed is not written again
	const before = seen.writes.filter((w) => buffers.includes(w.buffer)).length;
	hold.seek(100);
	assert.equal(seen.writes.filter((w) => buffers.includes(w.buffer)).length, before);
	stop();
	hold.release();
});

test('held for an export: each frame asked for is drawn, at its resolution, and a canvas read later is painted again', async () => {
	const seen = afresh();
	const el = fakeElement(200, 100);
	const hold = holdFrames(el, { ratio: 3 });
	const stop = (await effectOf('ribbed-wave'))(el, {});
	await hold.ready();
	assert.deepEqual([el.canvas.width, el.canvas.height], [600, 300]);
	const drawn = () => seen.draws.length;
	hold.seek(0);
	assert.equal(drawn(), 1);
	hold.seek(100); // six steps of a 60th: its 30 a second cap does not hold here
	assert.equal(drawn(), 7);
	repaint(el.canvas);
	assert.equal(drawn(), 7, 'still there in this task');
	await settle();
	repaint(el.canvas);
	assert.equal(drawn(), 8, 'gone: drawn again');
	stop();
	repaint(el.canvas);
	assert.equal(drawn(), 8, 'stopped');
	hold.release();
});

test('a picture set still draws once, and an export can still hold it', async () => {
	const seen = afresh();
	const el = fakeElement(200, 100);
	const { stage, stop } = createStage(el, { still: true, shader: '@fragment fn fs() -> @location(0) vec4f { return vec4f(1.0); }' });
	await settle();
	assert.equal(stage.still, true);
	assert.equal(seen.draws.length, 1);
	const hold = holdFrames(el, { ratio: 3 });
	assert.equal(await hold.ready(), 1);
	assert.deepEqual([el.canvas.width, el.canvas.height], [600, 300]);
	const before = seen.draws.length;
	hold.seek(0);
	assert.equal(seen.draws.length, before + 1);
	hold.release();
	stop();
	assert.equal(seen.live.size, 0);
});

test('stopped before its device is there, nothing is left and nothing is drawn', async () => {
	const seen = afresh();
	const el = fakeElement();
	(await effectOf('blown-water'))(el, {})();
	await settle();
	assert.equal(seen.live.size, 0);
	assert.equal(seen.draws.length, 0);
	assert.ok(el.canvas, 'and the canvas is left for next time');
});

test('a photo that cannot be loaded: the canvas goes, the still stays, everything is freed', async () => {
	const seen = afresh();
	const el = fakeElement();
	(await effectOf('photo-glitch'))(el, { src: '/missing.webp' });
	await settle();
	assert.equal(el.canvas, null);
	assert.equal(seen.live.size, 0);
	assert.match(seen.warnings.join(), /missing\.webp/);
});

test('a picture from an image element is decoded first, and the copy let go of once the GPU has read it; a canvas is copied as it is', async () => {
	const gpu = await getGpu();
	const image = new Image();
	const canvas = document.createElement('canvas');
	Object.assign(canvas, { width: 40, height: 20 });
	seen.copied.length = 0;
	const [photo, drawn] = [await gpuImage(gpu, image), await gpuImage(gpu, canvas)];
	assert.notEqual(seen.copied[0], image);
	assert.equal(seen.copied[0].closed, true);
	assert.equal(seen.copied[1], canvas);
	assert.deepEqual([photo.width, photo.height, drawn.width, drawn.height], [1000, 800, 40, 20]);
	photo.destroy();
	drawn.destroy();
});

test('a picture of bytes: empty to begin with, made again only when its size changes', async () => {
	const gpu = await getGpu();
	const before = seen.live.size;
	const field = gpuBytes(gpu, { channels: 1 });
	const first = field.view;
	assert.equal(field.write(new Uint8Array(6), 3, 2), true);
	const second = field.view;
	assert.notEqual(second, first);
	assert.equal(field.write(new Uint8Array(6), 3, 2), false);
	assert.equal(field.view, second);
	assert.throws(() => field.write(new Uint8Array(5), 3, 2), /5 bytes/);
	assert.equal(seen.live.size, before + 1);
	field.destroy();
	assert.equal(seen.live.size, before);
	// an effect stopped while it was getting ready may still write
	assert.equal(field.write(new Uint8Array(20), 5, 4), false);
	assert.equal(seen.live.size, before, 'nothing is made once it is freed');
});
