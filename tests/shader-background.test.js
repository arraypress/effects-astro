import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fakeBrowser, fakeElement, uniformsOf, settle } from './fake-gpu.js';
import { holdFrames } from '../src/runtime/loop.js';
import { SHADER_BACKGROUNDS, livePalette, readColor, shaderBackground, shaderBackgroundPalette, shaderBackgroundSettings, shaderBackgroundFallback } from '../src/runtime/shader-background.js';
import { parseColor, mixOklab, turnHue } from '../src/runtime/color.js';

/**
 * Asserts two colours match to within rounding.
 *
 * @param {number[]} actual The colour got.
 * @param {number[]} expected The colour wanted.
 */
const near = (actual, expected) => actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 1e-6, `${actual} ≉ ${expected}`));

test('every shader background name has a shader, a file and nothing else', () => {
	const types = readFileSync(new URL('../src/runtime/shader-background.d.ts', import.meta.url), 'utf8');
	const union = types.slice(types.indexOf('export type ShaderBackgroundName'), types.indexOf(';', types.indexOf('export type ShaderBackgroundName')));
	const names = [...union.matchAll(/'([a-z-]+)'/g)].map((m) => m[1]);
	assert.equal(names.length, 6);
	assert.deepEqual(Object.keys(SHADER_BACKGROUNDS).sort(), [...names].sort());
	const files = readdirSync(new URL('../src/runtime/shader-backgrounds/', import.meta.url)).filter((f) => !f.startsWith('common.'));
	assert.deepEqual(files.sort(), names.map((name) => `${name}.js`).sort());
});

test('readColor reads hex and rgb(), and nothing else', () => {
	assert.deepEqual(readColor('#ff0000'), [1, 0, 0]);
	assert.deepEqual(readColor(' #0f0 '), [0, 1, 0]);
	assert.deepEqual(readColor('rgb(0, 0, 255)'), [0, 0, 1]);
	assert.deepEqual(readColor('rgba(255 255 255 / 0.5)'), [1, 1, 1]);
	assert.equal(readColor('oklch(70% 0.2 150)'), null);
	assert.equal(readColor('red'), null);
	assert.equal(readColor(''), null);
});

test('shaderBackgroundPalette derives all four colours from the accent and background', () => {
	const accent = parseColor('#00e472');
	const bg = parseColor('#ffffff');
	const [c1, c2, c3, c4] = shaderBackgroundPalette({ accent: '#00e472', background: '#ffffff' });
	assert.deepEqual(c1, accent);
	near(c2, mixOklab(accent, bg, 0.55));
	// A green's yellow side is the lesser turn: the third turns that way and is lifted.
	near(c3, turnHue(accent, -30, 0.06));
	near(c4, turnHue(accent, 45));
	// On a light page the second is a pale tint, not a dark shade.
	assert.ok(c2.every((c, i) => c >= accent[i]));
});

test('shaderBackgroundPalette turns the third towards yellow from either side', () => {
	const amber = parseColor('#f59e0b');
	const [, , c3, c4] = shaderBackgroundPalette({ accent: '#f59e0b' });
	near(c3, turnHue(amber, 30, 0.06));
	near(c4, turnHue(amber, -45));
});

test('shaderBackgroundPalette falls back to a green accent on black', () => {
	const [c1, c2] = shaderBackgroundPalette({ accent: '', background: 'not a colour' });
	assert.deepEqual(c1, [0, 0.89, 0.45]);
	near(c2, mixOklab([0, 0.89, 0.45], [0, 0, 0], 0.55));
});

test('shaderBackgroundPalette puts given colours first, skipping unreadable ones', () => {
	const derived = shaderBackgroundPalette({ accent: '#00e472' });
	const palette = shaderBackgroundPalette({ accent: '#00e472', colors: ['nope', '#ff0000', 'rgb(0, 0, 255)'] });
	assert.deepEqual(palette[0], [1, 0, 0]);
	assert.deepEqual(palette[1], [0, 0, 1]);
	assert.deepEqual(palette.slice(2), derived.slice(2));
	assert.equal(shaderBackgroundPalette({ colors: ['#111111', '#222222', '#333333', '#444444', '#555555'] }).length, 4);
});

test('shaderBackgroundSettings clamps speed to 0–4 and intensity to 0–2', () => {
	assert.deepEqual(shaderBackgroundSettings({}), { speed: 1, intensity: 1, frame: 12 });
	assert.deepEqual(shaderBackgroundSettings({ speed: 9, intensity: 5, frame: 3 }), { speed: 4, intensity: 2, frame: 3 });
	assert.deepEqual(shaderBackgroundSettings({ speed: -1, intensity: -1 }), { speed: 0, intensity: 0, frame: 12 });
	assert.deepEqual(shaderBackgroundSettings({ speed: 0, intensity: 0 }), { speed: 0, intensity: 0, frame: 12 });
	assert.deepEqual(shaderBackgroundSettings(/** @type {any} */ ({ speed: 'fast', intensity: null })), { speed: 1, intensity: 1, frame: 12 });
});

test('shaderBackgroundFallback paints the first and third colours as soft pools', () => {
	const css = shaderBackgroundFallback([[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 1]]);
	assert.match(css, /radial-gradient\(ellipse 55% 70% at 75% 25%, rgba\(255,0,0,0\.14\), transparent 65%\)/);
	assert.match(css, /radial-gradient\(ellipse 60% 70% at 20% 75%, rgba\(0,0,255,0\.1\), transparent 65%\)/);
});

test('ShaderBackground fades the bottom by default and passes the rest to the runtime', () => {
	const source = readFileSync(new URL('../src/components/ShaderBackground.astro', import.meta.url), 'utf8');
	assert.match(source, /fade = 'bottom'/);
	assert.match(source, /<EffectCanvas\s+name="shader-background"/);
	assert.match(source, /mount\('\[data-effect-shader-background\]', shaderBackground\)/);
});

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
