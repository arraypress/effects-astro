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
 * one still frame. Without WebGL nothing is drawn.
 */

import { createStage, SLOW_FPS } from './stage.js';
import { GLSL_OKLAB, parseColor, toOklab } from './color.js';
import { GLSL_QUIET, quietUniform } from './glsl.js';
import { loadImage, imageTexture, coverScale, GLSL_COVER } from './image.js';
import { drawShape } from './shape.js';
import { frameNow } from './loop.js';
import { prefersReducedMotion } from './device.js';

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

const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform sampler2D uPhoto;
uniform sampler2D uDepth;
uniform sampler2D uMark;
uniform vec2 uScale;
uniform float uReady;
uniform float uTiles;
uniform float uBend;
uniform float uCut;
uniform float uAmbient;
uniform float uGrey;
uniform float uGlow;
uniform float uPhase;
uniform float uOn;
uniform vec3 uLight;
${GLSL_OKLAB}
${GLSL_QUIET}
${GLSL_COVER}

float depthAt(vec2 uv, float bias) { return texture2D(uDepth, uv, bias).r; }

void main() {
	if (uReady < 0.5) {
		gl_FragColor = vec4(0.0);
		return;
	}
	vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
	float aspect = uRes.x / uRes.y;
	vec2 uv = px / uRes;
	vec2 puv = coverUv(uv, uScale);
	vec3 photo = texture2D(uPhoto, puv).rgb;
	float d = depthAt(puv, 1.0);

	// the surface's slope from the depth map, a few pixels either side, smoothed
	vec2 e = 3.0 / uRes * uScale;
	float dx = (depthAt(puv + vec2(e.x, 0.0), 2.0) - depthAt(puv - vec2(e.x, 0.0), 2.0)) / (2.0 * e.x);
	float dy = (depthAt(puv + vec2(0.0, e.y), 2.0) - depthAt(puv - vec2(0.0, e.y), 2.0)) / (2.0 * e.y);
	vec3 n = normalize(vec3(-dx * 0.25, -dy * 0.25, 1.0));
	float person = smoothstep(uCut - 0.05, uCut + 0.05, d);

	// the grid, square cells across the width, shifted by how near the surface is so it bends round the face
	vec2 c = vec2(uv.x * aspect, uv.y) * (uTiles / aspect);
	float near = d - uCut;
	c += vec2(near * uBend * 1.2, near * uBend * 0.3 - uPhase);
	// the mask is one whole cell and repeats, so the grid has no seams
	float shape = texture2D(uMark, c).a;
	float halo = texture2D(uMark, c, 3.5).a;
	float light = (shape + uGlow * halo * 0.7) * person * (0.2 + 0.8 * clamp(n.z, 0.0, 1.0)) * uOn;
	light *= mix(1.0 - uQuiet.w, 1.0, quietOpen(vec2((uv.x - 0.5) * aspect, 0.5 - uv.y)));

	// the room: the photo dim and grey; the light takes the skin's own tone
	float lum = dot(photo, vec3(0.2126, 0.7152, 0.0722));
	vec3 base = toOklab(mix(photo, vec3(lum), uGrey) * uAmbient);
	vec3 lit = vec3(uLight.x * (0.55 + 0.6 * lum), uLight.yz);
	vec3 col = fromOklab(mix(base, lit, clamp(light, 0.0, 1.0)));
	gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

const clamp01 = (/** @type {number} */ x) => Math.min(1, Math.max(0, x));

/**
 * The settings, filled with the defaults.
 *
 * @param {Partial<LightProjectionConfig>} config The settings.
 * @returns {typeof PROJECTION_DEFAULTS & Partial<LightProjectionConfig> & { speed: number }} The settings.
 */
export const projectionSettings = (config) => ({ ...PROJECTION_DEFAULTS, speed: 1, ...config });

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
 * A CSS `background` that stands in before the shader starts and without WebGL: the photo, dimmed.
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
export async function projectionCell(config) {
	const { size, mark } = projectionSettings(config);
	const mask = await drawShape({ src: mark, padding: (1 - Math.min(0.95, Math.max(0.05, size))) / 2 }, MASK, MASK);
	return mask.canvas;
}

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
	const loop = Math.max(0.5, o.loop);
	const start = frameNow();
	const light = toOklab(parseColor(o.color));
	let ready = false;
	let imageAspect = 1;
	let aspect = 0.8;
	/** @type {(WebGLTexture | null)[]} */
	const textures = [null, null, null];

	const { stage, stop } = createStage(el, {
		fragment: FRAG,
		alpha: true,
		still: frozen,
		fps: SLOW_FPS, // a slow drift and a stutter: every other frame is enough
		setup({ gl, uniform }) {
			gl.uniform1i(uniform('uPhoto'), 0);
			gl.uniform1i(uniform('uDepth'), 1);
			gl.uniform1i(uniform('uMark'), 2);
			gl.uniform1f(uniform('uTiles'), Math.max(1, o.tiles));
			gl.uniform1f(uniform('uBend'), clamp01(o.bend));
			gl.uniform1f(uniform('uCut'), clamp01(o.cut));
			gl.uniform1f(uniform('uAmbient'), clamp01(o.ambient));
			gl.uniform1f(uniform('uGrey'), clamp01(o.grey));
			gl.uniform1f(uniform('uGlow'), clamp01(o.glow));
			gl.uniform3f(uniform('uLight'), light[0], light[1], light[2]);
			return () => textures.forEach((t) => gl.deleteTexture(t));
		},
		resize({ gl, uniform, canvas }) {
			aspect = canvas.width / canvas.height;
			gl.uniform2fv(uniform('uScale'), coverScale(imageAspect, aspect));
			gl.uniform4f(uniform('uQuiet'), ...quietUniform(config.quiet, aspect));
		},
		uniforms({ gl, uniform }, now) {
			const beam = beamAt(o, frozen ? 0 : ((now - start) / 1000) * Math.max(0, o.speed));
			gl.uniform1f(uniform('uPhase'), beam.phase);
			gl.uniform1f(uniform('uOn'), beam.on);
			gl.uniform1f(uniform('uReady'), ready ? 1 : 0);
			textures.forEach((t, i) => {
				if (!t) return;
				gl.activeTexture(gl.TEXTURE0 + i);
				gl.bindTexture(gl.TEXTURE_2D, t);
			});
		},
	});
	if (!stage) return stop;
	// it repeats exactly: a recording takes one whole cycle (./export/field-video.js)
	if (!frozen) el.dataset.effectCycle = String(loop / o.speed);

	let alive = true;
	Promise.all([loadImage(o.photo), loadImage(o.depth), projectionCell(o)])
		.then(([photo, depth, mask]) => {
			if (!alive) return;
			const { gl, uniform, program } = stage;
			[photo, depth, mask].forEach((source, i) => {
				gl.activeTexture(gl.TEXTURE0 + i);
				textures[i] = imageTexture(gl, source, { mipmap: true });
				if (i === 2) {
					gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
					gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
				}
			});
			imageAspect = photo.naturalWidth / photo.naturalHeight;
			gl.useProgram(program);
			gl.uniform2fv(uniform('uScale'), coverScale(imageAspect, aspect));
			ready = true;
			stage.redraw();
		})
		.catch((error) => {
			// the still stays
			console.warn('[effects-astro]', error);
		});
	return () => {
		alive = false;
		delete el.dataset.effectCycle;
		stop();
	};
}
