import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fakeBrowser, fakeElement, settle, uniformsOf } from './fake-gpu.js';
import { holdFrames } from '../src/runtime/loop.js';
import { uniformBlock, uniformLayout } from '../src/runtime/uniforms.js';
import { loadPaperShader, paperSettings, paperShader, paperValues, valuesFor } from '../src/runtime/paper.js';
import { paperSizing } from '../src/vendor/paper/sizing.js';
import { PRESETS } from '../src/vendor/paper/presets.js';

const folder = new URL('../src/vendor/paper/shaders/', import.meta.url);
/** Paper's shaders, by name. */
const names = readdirSync(folder).map((f) => f.replace('.js', ''));

/** What the host adds to a shader's settings, on a canvas of some size. */
const hostValues = (values, canvas = { width: 400, height: 500, pixelRatio: 2, imageAspectRatio: 1.5 }) => ({ ...canvas, isImage: true, time: 1, ...paperSizing(values, canvas) });

test('every shader has a preset, and loads by its name from a path written out, so bundlers split it from a package', async () => {
	assert.deepEqual(names, Object.keys(PRESETS).sort());
	const host = readFileSync(new URL('../src/runtime/paper.js', import.meta.url), 'utf8');
	for (const name of names) {
		assert.ok(PRESETS[name].length > 0, name);
		assert.ok(host.includes(`import('../vendor/paper/shaders/${name}.js')`), name);
		assert.match((await loadPaperShader(name)).shader, /@fragment fn fs\(/, name);
	}
	await assert.rejects(loadPaperShader('nope'), /No Paper shader "nope"/);
	await assert.rejects(loadPaperShader('toString'), /No Paper shader/);
});

test('every translated file names Paper, says it was changed, and names the licence', () => {
	const files = [...names.map((name) => `shaders/${name}.js`), 'logo-depth.js', 'wgsl.js', 'sizing.js'];
	for (const file of files) {
		const head = readFileSync(new URL(`../${file}`, folder), 'utf8').slice(0, 900);
		assert.match(head, /github\.com\/paper-design\/shaders/, file);
		assert.match(head, /changed by this package/, file);
		assert.match(head.replace(/\s\*?\s*/g, ' '), /Apache License 2\.0/, file);
	}
});

test('paperSettings starts from the named preset, any case, and lays settings over it', () => {
	const beach = paperSettings({ shader: 'mesh-gradient', preset: 'BEACH', params: { swirl: 0.9 } });
	assert.deepEqual(beach.colors, ['#bcecf6', '#00aaff', '#00f7ff', '#ffd447']);
	assert.equal(beach.swirl, 0.9);
	assert.equal(paperSettings({ shader: 'mesh-gradient', preset: 'nope' }).colors.length, 4);
	assert.deepEqual(paperSettings({ shader: 'mesh-gradient', colors: ['#000000'] }).colors, ['#000000']);
	assert.throws(() => paperSettings({ shader: /** @type {any} */ ('nope') }), /No Paper shader/);
});

test('paperValues turns settings into what the shader reads', () => {
	const values = paperValues('dithering', { size: 3, shape: 'swirl', type: '4x4', fit: 'cover', colorFront: '#ff0000', speed: 2 });
	// `size` goes by another name in dithering, named options are their numbers, and `speed` steers the host
	assert.deepEqual(values, { pxSize: 3, shape: 6, type: 3, fit: 2, colorFront: [1, 0, 0, 1] });
	assert.deepEqual(paperValues('mesh-gradient', { colors: ['#ffffff', '#000000'] }), { colors: [[1, 1, 1, 1], [0, 0, 0, 1]], colorsCount: 2 });
});

test('a shader names only settings it is given, and every preset fills every one of them', async () => {
	for (const name of names) {
		const { uniforms, shader, textures = {} } = await loadPaperShader(name);
		const { read } = uniformsOf(`struct Uniforms {\n}\n${shader}`);
		assert.deepEqual(read.filter((u) => u !== 'res' && !(u in uniforms)), [], `${name} reads what it does not list`);
		for (const texture of Object.keys(textures)) assert.ok(['image', 'noiseTexture'].includes(texture), `${name}: ${texture}`);
		for (const { name: preset } of PRESETS[name]) {
			const values = paperValues(name, paperSettings({ shader: /** @type {any} */ (name), preset }));
			const block = uniformBlock(uniformLayout(uniforms));
			block.set(valuesFor(uniforms)({ ...values, ...hostValues(values) })); // throws on a value of the wrong length
			assert.deepEqual(block.unset(), [], `${name}, ${preset}`);
			assert.ok(new Float32Array(block.bytes).every(Number.isFinite), `${name}, ${preset}: a number`);
		}
	}
});

test('valuesFor picks out what is read, renames `type`, and fills a list of colours up to the length of the shader\'s', () => {
	const read = valuesFor({ kind: 'f32', colors: 'array<vec4f, 3>', colorsCount: 'f32' });
	const red = [1, 0, 0, 1];
	const none = [0, 0, 0, 0];
	assert.deepEqual(read({ type: 2, colors: [red], colorsCount: 1, speed: 4 }), { kind: 2, colors: [red, none, none], colorsCount: 1 });
	assert.deepEqual(read({ colors: [red, red, red, red] }).colors, [red, red, red], 'no more than it has room for');
});

/** Paper's sizing settings, as its presets for a whole canvas have them. */
const PLAIN = { fit: 1, scale: 1, rotation: 0, offsetX: 0, offsetY: 0, originX: 0.5, originY: 0.5, worldWidth: 0, worldHeight: 0 };
/** Where a pixel lands. */
const at = ([across, down, start], x, y) => [0, 1].map((i) => +(across[i] * x + down[i] * y + start[i]).toFixed(6) + 0);

test('sizing: the middle is 0, an object keeps its shape, a pattern shows more of itself, a picture fits or covers', () => {
	const canvas = { width: 400, height: 500, pixelRatio: 2, imageAspectRatio: 2 };
	const plain = paperSizing(PLAIN, canvas);
	for (const uv of [plain.objectUV, plain.responsiveUV, plain.patternUV]) assert.deepEqual(at(uv, 200, 250), [0, 0]);
	assert.deepEqual(at(plain.imageUV, 200, 250), [0.5, 0.5]);
	// contained: a square as wide as the canvas, its top edge up
	assert.deepEqual(plain.objectBoxSize, [400, 400]);
	assert.deepEqual(at(plain.objectUV, 0, 50), [-0.5, 0.5]);
	assert.deepEqual(at(plain.responsiveUV, 400, 500), [0.5, -0.5]);
	// the picture touches both sides, then covers top and bottom; y runs down
	assert.deepEqual(at(plain.imageUV, 0, 150), [0, 0]);
	assert.deepEqual(at(plain.imageUV, 400, 350), [1, 1]);
	assert.deepEqual(at(paperSizing({ ...PLAIN, fit: 2 }, canvas).imageUV, 200, 500), [0.5, 1]);
	// in hundredths of a CSS pixel: a hundred of them, two hundred of the canvas's, on a canvas of any size
	for (const width of [400, 1600]) assert.deepEqual(at(paperSizing({ ...PLAIN, fit: 0 }, { ...canvas, width }).patternUV, width / 2 + 200, 250), [1, 0]);
});

test('sizing: scale, offset, turn and origin', () => {
	const canvas = { width: 400, height: 400, pixelRatio: 1, imageAspectRatio: 1 };
	const uv = (settings, x, y) => at(paperSizing({ ...PLAIN, ...settings }, canvas).objectUV, x, y);
	assert.deepEqual(uv({ scale: 2 }, 400, 200), [0.25, 0], 'twice the size: half as much of it');
	assert.deepEqual(uv({ offsetX: 0.25, offsetY: 0.25 }, 300, 300), [0, 0], 'moved right and down');
	assert.deepEqual(uv({ rotation: 90 }, 400, 200), [0, 0.5], 'turned a quarter');
	const world = { worldWidth: 100, worldHeight: 100, fit: 0 };
	assert.deepEqual(uv({ ...world, originX: 0, originY: 0 }, 50, 50), [0, 0], 'from the top left');
	assert.deepEqual(uv({ ...world, originX: 1, originY: 1 }, 350, 350), [0, 0], 'from the bottom right');
});

test('the host: the time is `speed` times what has gone by, from the moment `frame` names', async () => {
	const seen = fakeBrowser();
	const el = fakeElement();
	const hold = holdFrames(el, { ratio: 1 });
	const stop = paperShader(el, { shader: 'mesh-gradient', params: { speed: 2, frame: 5000 } });
	await hold.ready();
	const { fields } = uniformLayout({ res: 'vec2f', ...(await loadPaperShader('mesh-gradient')).uniforms });
	/** The time the last write set. */
	const time = () => new Float32Array(seen.writes.at(-1).bytes.buffer)[fields.time.offset / 4];
	hold.seek(0);
	assert.equal(time(), 5);
	hold.seek(1000);
	assert.ok(Math.abs(time() - 7) < 1e-3, `${time()}`);
	stop();
	hold.release();
	assert.equal(seen.live.size, 0);
});

test('the host: stopped at once, nothing is left; a name it does not know is a warning', async () => {
	const seen = fakeBrowser();
	const el = fakeElement();
	paperShader(el, { shader: 'god-rays' })();
	await settle();
	assert.equal(seen.live.size, 0);
	const warn = console.warn;
	const said = [];
	console.warn = (...words) => said.push(words.join(' '));
	paperShader(el, /** @type {any} */ ({ shader: 'nope' }));
	await settle();
	console.warn = warn;
	assert.match(said.join(), /No Paper shader "nope"/);
});

test('no module imports a path built at run time', () => {
	const root = new URL('../src/', import.meta.url);
	const sources = readdirSync(root, { recursive: true }).filter((f) => /\.(js|astro)$/.test(String(f)) && !String(f).startsWith('vendor'));
	for (const file of sources) assert.doesNotMatch(readFileSync(new URL(String(file), root), 'utf8'), /import\(\s*[^'"\s]/, String(file));
});
