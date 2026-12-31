import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeBrowser, fakeElement, uniformsOf, settle } from './fake-gpu.js';
import { holdFrames } from '../src/runtime/loop.js';
import { SHADER_BACKGROUNDS, shaderBackground } from '../src/runtime/shader-background.gpu.js';
import { shaderBackgroundFallback, livePalette } from '../src/runtime/shader-background.js';

/** Every shader background, by name. */
const names = Object.keys(SHADER_BACKGROUNDS);

globalThis.getComputedStyle ??= /** @type {any} */ (() => ({ getPropertyValue: () => '' }));

test('without WebGPU the canvas goes and gradients in the same colours stand in', () => {
	const el = fakeElement();
	el.style ??= {};
	const stop = shaderBackground(el, { effect: 'silk', colors: ['#ff0000', '#00ff00'] });
	assert.ok(!el.canvas, 'the canvas is taken away');
	assert.equal(el.style.background, shaderBackgroundFallback(livePalette(el, { colors: ['#ff0000', '#00ff00'] })));
	stop();
});

test('a name it does not know warns and draws nothing', () => {
	const warn = console.warn;
	const said = [];
	console.warn = (...words) => said.push(words.join(' '));
	const stop = shaderBackground(fakeElement(), /** @type {any} */ ({ effect: 'nope' }));
	console.warn = warn;
	assert.deepEqual(said, ['[effects-astro] No shader background "nope"']);
	stop();
});

test('every shader reads the settings it lists and no others, and hands a straight colour to premultiply', () => {
	for (const [name, { shader, uniforms }] of Object.entries(SHADER_BACKGROUNDS)) {
		const read = new Set([...shader.matchAll(/\bu\.(\w+)/g)].map((m) => m[1]));
		read.delete('res');
		assert.deepEqual([...read].sort(), Object.keys(uniforms).sort(), name);
		const body = shader.slice(shader.indexOf('@fragment'));
		const returned = body.match(/\breturn [^;]*;/g) ?? [];
		assert.ok(returned.length > 0 && returned.every((line) => line.startsWith('return premultiply(')), `${name} returns a straight colour`);
	}
});

test('only mesh-gradient, grain-gradient and silk read the fourth colour', () => {
	assert.deepEqual(names.filter((name) => SHADER_BACKGROUNDS[name].shader.includes('u.colors[3]')).sort(), ['grain-gradient', 'mesh-gradient', 'silk']);
});

test('every shader background starts, sets every setting and frees everything when stopped', async () => {
	const seen = fakeBrowser();
	for (const effect of names) {
		for (const list of ['shaders', 'draws', 'writes', 'warnings']) seen[list].length = 0;
		const el = fakeElement();
		const hold = holdFrames(el, { ratio: 1 });
		const stop = shaderBackground(el, { effect, interactive: true });
		await hold.ready();
		await settle();
		hold.seek(0);
		hold.seek(200);
		assert.deepEqual(seen.warnings, [], effect);
		assert.ok(seen.draws.some((d) => d.target.canvas), `${effect} is drawn`);
		assert.equal(uniformsOf(seen.shaders[0]).declared.length, Object.keys(SHADER_BACKGROUNDS[effect].uniforms).length + 1, effect);
		stop();
		assert.equal(seen.live.size, 0, effect);
		hold.release();
	}
});
