/**
 * @module @arraypress/effects-astro/light-projection
 *
 * A mark projected onto a face: a portrait in a dark room, a projector
 * throwing a grid of one shape (a logo, a glyph) across it in coloured
 * light. The light lands only on the person, found from a depth map of the
 * photo (nearer is brighter), and wraps round them: the grid shifts with
 * how near each part is, so its rows and columns bend over the brow, the
 * nose and the cheeks, and it fades where the face turns away. The photo is
 * taken down to a dim grey so the light carries the colour; it is brighter
 * on pale skin and fainter on dark, as light is.
 *
 * One cycle (`loop` seconds, repeating exactly): the grid drifts down one
 * row, and near the end the projector stutters off and on (`flicker`).
 *
 * The cycle is here in plain JavaScript too (`beamAt`, `cellAt`). Transparent
 * until the photo, its depth map and the shape have loaded (the element's
 * own still shows), then opaque; with prefers-reduced-motion (or `speed: 0`)
 * one still frame. Without WebGPU nothing is drawn.
 */

import { createStage, SLOW_FPS } from './stage.js';
import { gpuImage } from './texture.js';
import { WGSL_COVER, WGSL_OKLAB, WGSL_QUIET, quietUniform } from './wgsl.js';
import { parseColor, toOklab } from './color.js';
import { loadImage, coverScale } from './image.js';
import { frameNow } from './loop.js';
import { prefersReducedMotion } from './device.js';
import { drawShape } from './shape.js';

/**
 * @typedef {object} LightProjectionConfig
 * @property {string} photo The portrait (same origin, or served for CORS).
 * @property {string} depth Its depth map, the same size: nearer is brighter (any greyscale image).
 * @property {string} mark The shape projected: an image (an SVG logo, a PNG), drawn where it is opaque.
 * @property {string} [color='#39ff88'] The light's colour.
 * @property {number} [tiles=7] Shapes across the width.
 * @property {number} [size=0.56] A shape's share of its cell, 0–1.
 * @property {number} [bend=0.5] How far the grid wraps round the face, 0–1.
 * @property {number} [cut=0.42] Where the person starts in the depth map, 0–1: nearer than this takes the light.
 * @property {number} [ambient=0.3] How much of the photo shows unlit, 0–1.
 * @property {number} [grey=0.9] How far the photo goes grey, 0–1.
 * @property {number} [glow=0.45] Light bleeding round each shape, 0–1.
 * @property {number} [flicker=0.6] How hard the projector stutters each cycle, 0–1; 0 for never.
 * @property {number} [loop=10] Seconds one cycle takes (the grid drifts one row).
 * @property {number} [seed=0] Where the cycle starts, so two canvases differ.
 * @property {number} [speed=1] Plays it faster or slower; 0 for one still frame.
 * @property {{ x?: number, y?: number, radius?: number, depth?: number } | null} [quiet=null]
 *   An area where the light is dimmed for copy: centre (0–1 from the top left), radius (share of the height), depth (0–1).
 */

/** The settings' defaults, shared by the shader and the JS twin. */
export const PROJECTION_DEFAULTS = {
	color: '#39ff88',
	tiles: 7,
	size: 0.56,
	bend: 0.5,
	cut: 0.42,
	ambient: 0.3,
	grey: 0.9,
	glow: 0.45,
	flicker: 0.6,
	loop: 10,
	seed: 0,
};

/** The stutter's moments, as shares of the cycle: [off, on] pairs, then it is steady again. */
export const STUTTER = [
	[0.86, 0.875],
	[0.89, 0.92],
	[0.935, 0.945],
];

/** One cell of the grid, the shape in its middle, in pixels a side (a power of two, so it repeats and is mipmapped). */
const MASK = 256;

/**
 * The settings, filled with the defaults.
 *
 * @param {Partial<LightProjectionConfig>} config The settings.
 * @returns {typeof PROJECTION_DEFAULTS & Partial<LightProjectionConfig> & { speed: number }} The settings.
 */
const projectionSettings = (config) => ({ ...PROJECTION_DEFAULTS, speed: 1, ...config });

/**
 * Where the projector is in its cycle at a time.
 *
 * @param {Partial<LightProjectionConfig>} config The settings.
 * @param {number} t Seconds (already at its speed).
 * @returns {{ phase: number, on: number }} The moment (0–1 of the cycle, also how far the grid has drifted, in rows),
 *   and how bright the light is (1 steady; lower while it stutters).
 */
export function beamAt(config, t) {
	const o = projectionSettings(config);
	const loop = Math.max(0.5, o.loop);
	const p = ((((t / loop + o.seed) % 1) + 1) % 1);
	const off = STUTTER.some(([a, b]) => p >= a && p < b);
	return { phase: p, on: off ? 1 - clamp01(o.flicker) * 0.92 : 1 };
}

/**
 * Where a point falls in the projected grid (the shader's, before the shape): which cell, and where in it.
 *
 * @param {Partial<LightProjectionConfig>} config The settings.
 * @param {number} x The point, 0–1 of the width.
 * @param {number} y The point, 0–1 of the height.
 * @param {{ aspect: number, depth?: number, phase?: number }} at The canvas's width over its height, the depth map
 *   there (0–1; default `cut`, where it does not move) and the cycle's moment.
 * @returns {{ col: number, row: number, u: number, v: number }} The cell, and the point within it (each 0–1).
 */
export function cellAt(config, x, y, at) {
	const o = projectionSettings(config);
	const near = (at.depth ?? o.cut) - o.cut;
	const cx = x * o.tiles + near * o.bend * 1.2;
	const cy = (y * o.tiles) / at.aspect + near * o.bend * 0.3 - (at.phase ?? 0);
	return { col: Math.floor(cx), row: Math.floor(cy), u: cx - Math.floor(cx), v: cy - Math.floor(cy) };
}

/**
 * A CSS `background` that stands in before the shader starts and without WebGPU: the photo, dimmed.
 *
 * @param {Pick<LightProjectionConfig, 'photo'> & Partial<LightProjectionConfig>} config The settings.
 * @returns {string} The CSS background.
 */
export function projectionStill(config) {
	const dim = Math.round((1 - clamp01(projectionSettings(config).ambient + 0.25)) * 100) / 100;
	return `linear-gradient(rgba(0,0,0,${dim}), rgba(0,0,0,${dim})), center / cover no-repeat url(${JSON.stringify(config.photo)})`;
}

/**
 * Draws one cell of the projected grid: the shape in its middle, as large a share of it as `size` says.
 *
 * @param {Pick<LightProjectionConfig, 'mark'> & Partial<LightProjectionConfig>} config The settings.
 * @returns {Promise<HTMLCanvasElement>} The cell: the shape opaque, the rest clear.
 * @throws {Error} When the shape cannot be loaded.
 */
async function projectionCell(config) {
	const { size, mark } = projectionSettings(config);
	const mask = await drawShape({ src: mark, padding: (1 - Math.min(0.95, Math.max(0.05, size))) / 2 }, MASK, MASK);
	return mask.canvas;
}

/** What the shader reads, as `u.name`. Those named after a setting are that setting. */
const UNIFORMS = {
	scale: 'vec2f', // how the photo is cropped to cover (`coverScale`)
	tiles: 'f32',
	bend: 'f32',
	cut: 'f32',
	ambient: 'f32',
	grey: 'f32',
	glow: 'f32',
	phase: 'f32', // how far the grid has drifted, rows (`beamAt`)
	on: 'f32', // how bright the projector is, 1 steady (`beamAt`)
	light: 'vec3f', // the light's colour, Oklab
	quiet: 'vec4f', // `quietUniform`
};

/** The fragment shader: the grid of shapes bent over the depth map, lit on the photo in Oklab. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_QUIET}
${WGSL_COVER}

fn depthAt(uv: vec2f, bias: f32) -> f32 { return textureSampleBias(depth, depthSampler, uv, bias).r; }

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let px = pos.xy;
	let aspect = u.res.x / u.res.y;
	let uv = px / u.res;
	let puv = coverUv(uv, u.scale);
	let skin = textureSample(photo, photoSampler, puv).rgb;
	let d = depthAt(puv, 1.0);

	// the surface's slope from the depth map, a few pixels either side, smoothed
	let e = 3.0 / u.res * u.scale;
	let dx = (depthAt(puv + vec2f(e.x, 0.0), 2.0) - depthAt(puv - vec2f(e.x, 0.0), 2.0)) / (2.0 * e.x);
	let dy = (depthAt(puv + vec2f(0.0, e.y), 2.0) - depthAt(puv - vec2f(0.0, e.y), 2.0)) / (2.0 * e.y);
	let n = normalize(vec3f(-dx * 0.25, -dy * 0.25, 1.0));
	let person = smoothstep(u.cut - 0.05, u.cut + 0.05, d);

	// the grid, square cells across the width, shifted by how near the surface is so it bends round the face
	var c = vec2f(uv.x * aspect, uv.y) * (u.tiles / aspect);
	let near = d - u.cut;
	c += vec2f(near * u.bend * 1.2, near * u.bend * 0.3 - u.phase);
	// the mask is one whole cell and repeats, so the grid has no seams
	let shape = textureSample(mark, markSampler, c).a;
	let halo = textureSampleBias(mark, markSampler, c, 3.5).a;
	var light = (shape + u.glow * halo * 0.7) * person * (0.2 + 0.8 * clamp(n.z, 0.0, 1.0)) * u.on;
	light *= mix(1.0 - u.quiet.w, 1.0, quietOpen(vec2f((uv.x - 0.5) * aspect, 0.5 - uv.y), u.quiet));

	// the room: the photo dim and grey; the light takes the skin's own tone
	let lum = dot(skin, vec3f(0.2126, 0.7152, 0.0722));
	let base = toOklab(mix(skin, vec3f(lum), u.grey) * u.ambient);
	let lit = vec3f(u.light.x * (0.55 + 0.6 * lum), u.light.yz);
	let col = fromOklab(mix(base, lit, clamp(light, 0.0, 1.0)));
	return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

/**
 * Clamps a number to 0–1.
 *
 * @param {number} x The number.
 * @returns {number} It, clamped.
 */
const clamp01 = (x) => Math.min(1, Math.max(0, x));

/**
 * Starts the projection on an element: a canvas inside it (its first), the photo, its depth map and the shape loaded.
 *
 * @param {HTMLElement} el The element.
 * @param {LightProjectionConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function lightProjection(el, config) {
	const o = projectionSettings(config);
	const frozen = o.speed <= 0 || prefersReducedMotion();
	const start = frameNow();
	let imageAspect = 1;
	/** The photo, its depth map and the grid's cell: loaded once, whatever happens to the device. */
	/** @type {Promise<[HTMLImageElement, HTMLImageElement, HTMLCanvasElement]> | null} */
	let pictures = null;

	const { stage, stop } = createStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		textures: { photo: 'linear', depth: 'linear', mark: 'repeat' },
		alpha: true,
		still: frozen,
		fps: SLOW_FPS, // a slow drift and a stutter: every other frame is enough
		async setup({ gpu, set, bind, keep }) {
			set({
				tiles: Math.max(1, o.tiles),
				bend: clamp01(o.bend),
				cut: clamp01(o.cut),
				ambient: clamp01(o.ambient),
				grey: clamp01(o.grey),
				glow: clamp01(o.glow),
				light: toOklab(parseColor(o.color)),
			});
			const [photo, depth, cell] = await (pictures ??= Promise.all([loadImage(config.photo), loadImage(config.depth), projectionCell(config)]));
			imageAspect = photo.naturalWidth / photo.naturalHeight;
			const [a, b, c] = await Promise.all([photo, depth, cell].map(async (source) => keep(await gpuImage(gpu, source, { mipmap: true })).view));
			bind({ photo: a, depth: b, mark: c });
		},
		resize({ set, canvas }) {
			const aspect = canvas.width / canvas.height;
			set({ scale: coverScale(imageAspect, aspect), quiet: quietUniform(config.quiet, aspect) });
		},
		frame({ set }, now) {
			const beam = beamAt(o, frozen ? 0 : ((now - start) / 1000) * Math.max(0, o.speed));
			set({ phase: beam.phase, on: beam.on });
		},
	});
	if (!stage) return stop;
	// it repeats exactly: a recording takes one whole cycle (./export/field-video.js)
	if (!frozen) el.dataset.effectCycle = String(Math.max(0.5, o.loop) / o.speed);
	return () => {
		delete el.dataset.effectCycle;
		stop();
	};
}
