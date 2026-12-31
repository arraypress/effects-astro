/**
 * @module @arraypress/effects-astro/paper
 *
 * The Paper Shaders catalogue on our stage: thirty shaders (mesh and grain
 * gradients, god rays, liquid metal, water, warp, dithering, halftones,
 * metaballs, voronoi and more), each with the presets Paper ships, run
 * without React and without the npm package. The shaders are
 * our WGSL translations of Paper's, in src/vendor/paper (Apache-2.0; see its
 * LICENSE and NOTICE); this is the host that feeds them.
 *
 * Settings are Paper's own names (`distortion`, `swirl`, `colorBack`…),
 * each read as `u.<name>`: colours from CSS strings, `colors` as an
 * array (and its count), named options (`shape: 'wave'`) as their numbers,
 * and the sizing every shader draws by. A `preset` is the starting point; settings
 * override it. `image` feeds the shaders that bend or trace a picture
 * (fluted glass, water, lens distortion, liquid metal, halftones…), and
 * `gradient` makes one from colours when there is no picture.
 *
 * Each shader is its own module, loaded when used, so a page pays only for
 * the shaders on it. Needs WebGPU; without it the element's background
 * shows. With prefers-reduced-motion, one still frame.
 */

import { createStage } from './stage.js';
import { gpuBytes, gpuImage } from './texture.js';
import { uniformLayout } from './uniforms.js';
import { paperSizing } from '../vendor/paper/sizing.js';
import { watchColors } from './mount.js';
import { loadImage } from './image.js';
import { getShaderColorFromString } from '../vendor/paper/get-shader-color-from-string.js';
import { getShaderNoiseTexture } from '../vendor/paper/get-shader-noise-texture.js';
import { PRESETS, ENUMS, RENAMES, FITS } from '../vendor/paper/presets.js';

/**
 * @typedef {object} PaperConfig
 * @property {string} shader The shader, by its file name: `mesh-gradient`, `god-rays`, `liquid-metal`…
 * @property {string} [preset] One of the shader's presets, by name (`Beach`, `Ink`…; any case). Default its first.
 * @property {Record<string, unknown>} [params] Paper's settings for the shader, over the preset's.
 * @property {string[]} [colors] The shader's colours, over the preset's (where it takes a list).
 * @property {string} [image] A picture for the shaders that bend or trace one.
 * @property {string[]} [gradient] Colours to make a picture from, when there is no `image`.
 * @property {number} [gradientAngle=135] The made picture's angle, degrees.
 * @property {number} [speed] How fast it moves, over the preset's (0 is still).
 * @property {number} [scale=1] Share of the pixel ratio drawn at.
 */

/** The shaders that sample their picture blurred (mip levels), as Paper's React components set up. */
const MIPMAPPED = new Set(['fluted-glass', 'gem-smoke', 'heatmap', 'liquid-metal', 'lens-distortion', 'paper-texture', 'water']);

/** Settings that are not uniforms: they steer the host. */
const HOST = new Set(['speed', 'frame']);

/**
 * The shader's settings: its preset (the named one or its first), with the
 * config's colours and settings over it.
 *
 * @param {PaperConfig} config The config.
 * @returns {Record<string, any>} Every setting.
 * @throws {Error} When the shader is not in the catalogue.
 */
export function paperSettings(config) {
	const presets = PRESETS[/** @type {keyof typeof PRESETS} */ (config.shader)];
	if (!presets) throw new Error(`No Paper shader "${config.shader}"`);
	const wanted = config.preset?.toLowerCase();
	const preset = presets.find((p) => p.name.toLowerCase() === wanted) ?? presets[0];
	return {
		...preset.params,
		...(config.colors ? { colors: config.colors } : {}),
		...(config.speed !== undefined ? { speed: config.speed } : {}),
		...config.params,
	};
}

/**
 * The settings as the shader takes them: colours as RGBA, named options as
 * their numbers, `colors` with its count.
 *
 * @param {string} shader The shader.
 * @param {Record<string, any>} settings Its settings.
 * @returns {Record<string, any>} Numbers, booleans and colours, by the name the shader reads each under.
 */
export function paperValues(shader, settings) {
	/** @type {Record<string, any>} */
	const out = {};
	const named = ENUMS[/** @type {keyof typeof ENUMS} */ (shader)] ?? {};
	/** @type {Record<string, string>} */
	const renamed = RENAMES[/** @type {keyof typeof RENAMES} */ (shader)] ?? {};
	for (const [setting, value] of Object.entries(settings)) {
		if (HOST.has(setting) || value === undefined || value === null) continue;
		// Some settings feed a uniform of another name (`size` → `u_pxSize`).
		const key = renamed[setting] ?? setting;
		if (key === 'colors' && Array.isArray(value)) {
			out.colors = value.map((c) => getShaderColorFromString(c));
			out.colorsCount = value.length;
		} else if (key === 'fit') {
			out.fit = typeof value === 'string' ? FITS[/** @type {keyof typeof FITS} */ (value)] ?? 2 : value;
		} else if (typeof value === 'string' && /** @type {Record<string, any>} */ (named)[setting]) {
			out[key] = /** @type {Record<string, any>} */ (named)[setting][value] ?? 0;
		} else if (typeof value === 'string') {
			out[key] = getShaderColorFromString(value);
		} else {
			out[key] = value;
		}
	}
	return out;
}

/**
 * A picture made from colours: a linear gradient, square.
 *
 * @param {string[]} colors The colours.
 * @param {number} angle Degrees.
 * @returns {HTMLCanvasElement} The picture.
 */
function gradientImage(colors, angle) {
	const size = 512;
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = size;
	const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
	const a = (angle * Math.PI) / 180;
	const dx = Math.cos(a) * size;
	const dy = Math.sin(a) * size;
	const g = ctx.createLinearGradient((size - dx) / 2, (size - dy) / 2, (size + dx) / 2, (size + dy) / 2);
	colors.forEach((c, i) => g.addColorStop(colors.length === 1 ? 0 : i / (colors.length - 1), c));
	ctx.fillStyle = g;
	ctx.fillRect(0, 0, size, size);
	return canvas;
}

/**
 * The pictures a shader reads: its image (prepared, for the shaders that trace one; made from the `gradient` when there
 * is none), and the noise picture some of them sample.
 *
 * @param {PaperConfig} config The settings.
 * @param {import('../vendor/paper/wgsl.js').PaperShader} shader The shader.
 * @returns {Promise<{ image?: HTMLImageElement | HTMLCanvasElement, noiseTexture?: HTMLImageElement }>} Those there are, loaded.
 * @throws {Error} When the image can't be loaded.
 */
async function paperPictures(config, { textures = {}, prepare }) {
	/** @type {{ image?: HTMLImageElement | HTMLCanvasElement, noiseTexture?: HTMLImageElement }} */
	const pictures = {};
	if ('image' in textures) {
		if (config.image) {
			const image = await loadImage(config.image);
			pictures.image = prepare ? await prepare(image) : image;
		} else if (config.gradient?.length) pictures.image = gradientImage(config.gradient, config.gradientAngle ?? 135);
	}
	if ('noiseTexture' in textures) {
		const noise = getShaderNoiseTexture();
		if (noise) pictures.noiseTexture = await noise.decode().then(() => noise);
	}
	return pictures;
}

/**
 * Something that takes a moment to start, which can be stopped at any time.
 *
 * @param {Promise<() => void>} starting It: how to stop it, once it has started. A failure is a warning.
 * @returns {() => void} Stops it, at once or as soon as it has started.
 */
function stoppable(starting) {
	let stopped = false;
	let stop = () => {};
	starting
		.then((s) => {
			if (stopped) s();
			else stop = s;
		})
		.catch((error) => console.warn('[effects-astro]', error));
	return () => {
		stopped = true;
		stop();
	};
}

/** @typedef {import('../vendor/paper/wgsl.js').PaperShader} PaperShader */

/**
 * Each shader, loaded on first use, in its own chunk. The paths are written
 * out, not built from the name: a bundler leaves a path it can't read as it
 * is, and the built site would have no file there.
 *
 * @type {Record<string, () => Promise<PaperShader>>}
 */
const LOADERS = {
	'color-panels': () => import('../vendor/paper/shaders/color-panels.js').then((m) => m.colorPanels),
	dithering: () => import('../vendor/paper/shaders/dithering.js').then((m) => m.dithering),
	'dot-grid': () => import('../vendor/paper/shaders/dot-grid.js').then((m) => m.dotGrid),
	'dot-orbit': () => import('../vendor/paper/shaders/dot-orbit.js').then((m) => m.dotOrbit),
	'fluted-glass': () => import('../vendor/paper/shaders/fluted-glass.js').then((m) => m.flutedGlass),
	'gem-smoke': () => import('../vendor/paper/shaders/gem-smoke.js').then((m) => m.gemSmoke),
	'god-rays': () => import('../vendor/paper/shaders/god-rays.js').then((m) => m.godRays),
	'grain-gradient': () => import('../vendor/paper/shaders/grain-gradient.js').then((m) => m.grainGradient),
	'halftone-cmyk': () => import('../vendor/paper/shaders/halftone-cmyk.js').then((m) => m.halftoneCmyk),
	'halftone-dots': () => import('../vendor/paper/shaders/halftone-dots.js').then((m) => m.halftoneDots),
	heatmap: () => import('../vendor/paper/shaders/heatmap.js').then((m) => m.heatmap),
	'image-dithering': () => import('../vendor/paper/shaders/image-dithering.js').then((m) => m.imageDithering),
	'lens-distortion': () => import('../vendor/paper/shaders/lens-distortion.js').then((m) => m.lensDistortion),
	'liquid-metal': () => import('../vendor/paper/shaders/liquid-metal.js').then((m) => m.liquidMetal),
	'mesh-gradient': () => import('../vendor/paper/shaders/mesh-gradient.js').then((m) => m.meshGradient),
	metaballs: () => import('../vendor/paper/shaders/metaballs.js').then((m) => m.metaballs),
	'neuro-noise': () => import('../vendor/paper/shaders/neuro-noise.js').then((m) => m.neuroNoise),
	'paper-texture': () => import('../vendor/paper/shaders/paper-texture.js').then((m) => m.paperTexture),
	'perlin-noise': () => import('../vendor/paper/shaders/perlin-noise.js').then((m) => m.perlinNoise),
	'pulsing-border': () => import('../vendor/paper/shaders/pulsing-border.js').then((m) => m.pulsingBorder),
	'simplex-noise': () => import('../vendor/paper/shaders/simplex-noise.js').then((m) => m.simplexNoise),
	'smoke-ring': () => import('../vendor/paper/shaders/smoke-ring.js').then((m) => m.smokeRing),
	spiral: () => import('../vendor/paper/shaders/spiral.js').then((m) => m.spiral),
	'static-mesh-gradient': () => import('../vendor/paper/shaders/static-mesh-gradient.js').then((m) => m.staticMeshGradient),
	'static-radial-gradient': () => import('../vendor/paper/shaders/static-radial-gradient.js').then((m) => m.staticRadialGradient),
	swirl: () => import('../vendor/paper/shaders/swirl.js').then((m) => m.swirl),
	voronoi: () => import('../vendor/paper/shaders/voronoi.js').then((m) => m.voronoi),
	warp: () => import('../vendor/paper/shaders/warp.js').then((m) => m.warp),
	water: () => import('../vendor/paper/shaders/water.js').then((m) => m.water),
	waves: () => import('../vendor/paper/shaders/waves.js').then((m) => m.waves),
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
 * @param {PaperConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function paperShader(el, config) {
	return stoppable(start(el, config));
}

/**
 * Loads the shader, then starts it.
 *
 * @param {HTMLElement} el The element.
 * @param {PaperConfig} config The settings.
 * @returns {Promise<() => void>} Stops it.
 */
async function start(el, config) {
	const paper = await loadPaperShader(config.shader);
	const { shader, uniforms, textures = {} } = paper;
	const read = valuesFor(uniforms);
	const settings = paperSettings(config);
	const values = paperValues(config.shader, settings);
	const { speed = 1, frame: from = 0 } = settings;
	const timed = 'time' in uniforms;
	/** Nothing in it moves: a texture, or a speed of 0. */
	const still = !timed || !speed;
	/** The colours it has now: a live change replaces them. */
	let colors = read({ colors: values.colors, colorsCount: values.colorsCount });
	/** @type {ReturnType<typeof paperPictures> | null} Loaded once, whatever happens to the device. */
	let pictures = null;
	let imageAspectRatio = 1;
	/** @type {number | null} The time of its first frame, ms: it starts from there, however long its pictures took. */
	let startTime = null;

	const { stage, stop } = createStage(el, {
		shader,
		uniforms,
		textures,
		scale: config.scale ?? 1,
		still,
		async setup({ gpu, set, bind, keep }) {
			const { image, noiseTexture } = await (pictures ??= paperPictures(config, paper));
			if ('image' in textures) {
				const picture = keep(image ? await gpuImage(gpu, image, { mipmap: MIPMAPPED.has(config.shader) }) : gpuBytes(gpu));
				bind({ image: picture.view });
				if ('width' in picture) imageAspectRatio = picture.width / picture.height;
			}
			if ('noiseTexture' in textures) bind({ noiseTexture: keep(noiseTexture ? await gpuImage(gpu, noiseTexture) : gpuBytes(gpu)).view });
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
