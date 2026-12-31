/**
 * @module @arraypress/effects-astro/paper.gpu
 *
 * The Paper Shaders catalogue (./paper.js), drawn with WebGPU: the same
 * settings, the same picture. The presets, what the settings mean and how
 * the pictures are made are that file's; the shaders are in
 * src/vendor/paper/shaders, translated to WGSL from Paper's (Apache-2.0; see
 * the LICENSE and NOTICE there), and this is the host that feeds them.
 *
 * A shader lists what it reads, and is handed that and no more: Paper's
 * settings by their own names, the time, and its coordinates as matrices,
 * worked out here once a size (src/vendor/paper/sizing.js).
 */

import { createGpuStage } from './gpu-stage.js';
import { gpuBytes, gpuImage } from './gpu-texture.js';
import { uniformLayout } from './uniforms.js';
import { MIPMAPPED, paperPictures, paperSettings, paperValues, stoppable } from './paper.js';
import { paperSizing } from '../vendor/paper/sizing.js';
import { watchColors } from './mount.js';

export { paperSettings } from './paper.js';

/** @typedef {import('../vendor/paper/wgsl.js').PaperShader} PaperShader */

/**
 * Each shader, loaded on first use, in its own chunk. The paths are written
 * out, not built from the name: a bundler leaves a path it can't read as it
 * is, and the built site would have no file there.
 *
 * @type {Record<string, () => Promise<PaperShader>>}
 */
const LOADERS = {
	dithering: () => import('../vendor/paper/shaders/dithering.gpu.js').then((m) => m.dithering),
	'fluted-glass': () => import('../vendor/paper/shaders/fluted-glass.gpu.js').then((m) => m.flutedGlass),
	'gem-smoke': () => import('../vendor/paper/shaders/gem-smoke.gpu.js').then((m) => m.gemSmoke),
	'god-rays': () => import('../vendor/paper/shaders/god-rays.gpu.js').then((m) => m.godRays),
	'grain-gradient': () => import('../vendor/paper/shaders/grain-gradient.gpu.js').then((m) => m.grainGradient),
	'mesh-gradient': () => import('../vendor/paper/shaders/mesh-gradient.gpu.js').then((m) => m.meshGradient),
	'neuro-noise': () => import('../vendor/paper/shaders/neuro-noise.gpu.js').then((m) => m.neuroNoise),
	'paper-texture': () => import('../vendor/paper/shaders/paper-texture.gpu.js').then((m) => m.paperTexture),
	'pulsing-border': () => import('../vendor/paper/shaders/pulsing-border.gpu.js').then((m) => m.pulsingBorder),
	warp: () => import('../vendor/paper/shaders/warp.gpu.js').then((m) => m.warp),
};

/** The settings a shader reads under another name, as WGSL keeps theirs for itself. */
const RENAMED = /** @type {Record<string, string>} */ ({ type: 'kind' });

/** What fills up a list of colours shorter than the shader's: nothing reads it. */
const NO_COLOR = [0, 0, 0, 0];

/**
 * A shader, by name.
 *
 * @param {string} name The shader (`mesh-gradient`, `gem-smoke`…).
 * @returns {Promise<PaperShader>} It.
 * @throws {TypeError} When there is no shader by that name.
 */
export async function loadPaperShader(name) {
	if (!Object.hasOwn(LOADERS, name)) throw new TypeError(`No Paper shader "${name}" (there are ${Object.keys(LOADERS).join(', ')})`);
	return LOADERS[name]();
}

/**
 * Picks out what a shader reads. A list of colours is made as long as the shader's, which has room for so many.
 *
 * @param {PaperShader['uniforms']} uniforms The settings it lists.
 * @returns {(values: Record<string, any>) => Record<string, import('./uniforms.js').UniformValue>} Given some values, those it reads, as it reads them.
 */
export function valuesFor(uniforms) {
	const { fields } = uniformLayout(uniforms);
	return (values) => {
		/** @type {Record<string, import('./uniforms.js').UniformValue>} */
		const out = {};
		for (const [setting, value] of Object.entries(values)) {
			const name = RENAMED[setting] ?? setting;
			const field = fields[name];
			if (!field) continue;
			out[name] = field.type.startsWith('array') ? Array.from({ length: field.runs }, (_, i) => value[i] ?? NO_COLOR) : value;
		}
		return out;
	};
}

/**
 * Starts a Paper shader on an element: a canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {import('./paper.js').PaperConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function paperShader(el, config) {
	return stoppable(start(el, config));
}

/**
 * Loads the shader, then starts it.
 *
 * @param {HTMLElement} el The element.
 * @param {import('./paper.js').PaperConfig} config The settings.
 * @returns {Promise<() => void>} Stops it.
 */
async function start(el, config) {
	const { shader, uniforms, textures = {}, prepare } = await loadPaperShader(config.shader);
	const read = valuesFor(uniforms);
	const settings = paperSettings(config);
	const values = paperValues(config.shader, settings);
	const { speed = 1, frame: from = 0 } = settings;
	const timed = 'time' in uniforms;
	/** The colours it has now: a live change replaces them. */
	let colors = read({ colors: values.colors, colorsCount: values.colorsCount });
	/** @type {ReturnType<typeof paperPictures> | null} Loaded once, whatever happens to the device. */
	let pictures = null;
	let imageAspectRatio = 1;
	/** @type {number | null} The time of its first frame, ms: it starts from there, however long its pictures took. */
	let startTime = null;

	const { stage, stop } = createGpuStage(el, {
		shader,
		uniforms,
		textures,
		scale: config.scale ?? 1,
		async setup({ gpu, set, bind, keep }) {
			const { image, noiseTexture } = await (pictures ??= paperPictures(config, { image: 'image' in textures, noiseTexture: 'noiseTexture' in textures, prepare }));
			// without a picture, one clear pixel
			if ('image' in textures) bind({ image: keep(image ? await gpuImage(gpu, image, { mipmap: MIPMAPPED.has(config.shader) }) : gpuBytes(gpu)).view });
			if ('noiseTexture' in textures) bind({ noiseTexture: keep(noiseTexture ? await gpuImage(gpu, noiseTexture) : gpuBytes(gpu)).view });
			if (image) imageAspectRatio = image.naturalWidth / image.naturalHeight;
			set(read({ ...values, isImage: !!image }));
		},
		resize({ set, canvas: { width, height }, ratio }) {
			const canvas = { width, height, pixelRatio: ratio, imageAspectRatio };
			set(read({ ...canvas, ...paperSizing(/** @type {any} */ (values), canvas) }));
		},
		frame({ set, still }, now) {
			set(colors);
			startTime ??= now;
			// a still keeps to its moment, whenever it is drawn again
			const seconds = still ? 0 : (now - startTime) / 1000;
			if (timed) set({ time: seconds * speed + from / 1000 });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		colors = read(paperValues(config.shader, { colors: next.colors }));
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
