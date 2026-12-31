/**
 * @module @arraypress/effects-astro/rain-on-glass
 *
 * Rain on a window over a photo, like looking out of a café on a wet
 * evening. Small beads sit on the glass; larger drops slide down it in
 * fits and starts, leaving clear trails that bead up and fog over again.
 * Each drop is a little lens, holding the photo sharp and upside down; the
 * rest of the photo is soft behind the condensation, its lights opened
 * into bokeh. The pointer wipes a clear patch that fogs back over.
 *
 * Transparent until the photo has loaded, then fading in over the `<img>`
 * under it (the component's), which is what shows without WebGL. With
 * reduced motion it is one still frame, drops and all.
 */

import { createStage } from './stage.js';
import { parseColor } from './color.js';
import { trail } from './pointer.js';
import { watchColors } from './mount.js';
import { pickColors } from './palettes.js';
import { loadImage, imageTexture, coverScale } from './image.js';
import { backdrop } from './rain-on-glass/backdrop.js';
import { createWipe } from './rain-on-glass/wipe.js';
import { FRAG } from './rain-on-glass/shader.js';
import { frameNow } from './loop.js';

/**
 * @typedef {object} RainOnGlassConfig
 * @property {string} src The photo behind the glass (same origin, or served with CORS).
 * @property {number} [rain=0.6] How much rain, 0–1: beads on the glass and drops running down it.
 * @property {number} [blur=0.6] How soft the photo is behind the glass, 0–1.
 * @property {number} [fog=0.5] How thick the condensation is, 0–1.
 * @property {number} [speed=1] How fast the drops run and the beads come and go, 0–3.
 * @property {boolean} [interactive=true] The pointer wipes a clear patch that fogs back over.
 * @property {string} [tint='#a3b8cc'] The colour of the fog.
 * @property {number} [bokeh=0.6] How strongly the photo's lights open into bokeh discs, 0–1.
 * @property {string[]} [colors] Colours for the bokeh discs (default: each light's own).
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`.
 */

/**
 * The settings when none are given.
 *
 * @type {Readonly<Required<Omit<RainOnGlassConfig, 'src' | 'colors' | 'palette'>>>}
 */
export const RAIN_DEFAULTS = Object.freeze({ rain: 0.6, blur: 0.6, fog: 0.5, speed: 1, interactive: true, tint: '#a3b8cc', bokeh: 0.6 });
/** CSS pixels to a unit of glass, the scale the drops are sized in. */
export const UNIT = 720;
/** Seconds into the rain the first frame is, so it opens mid-shower; and the moment the still frame shows. */
const OPENING = 40;
/** The wiping brush's radius, CSS pixels. */
const BRUSH = 58;
/** Seconds the canvas takes to fade in over the `<img>` once the photo has loaded. */
const FADE = 0.9;
/** Cells across the wipe grid. */
const WIPE_CELLS = 96;
/** The largest side the photo is put on the GPU at, pixels. */
const LARGEST = 2560;

/**
 * The settings with the defaults in, the shares held to 0–1.
 *
 * @param {RainOnGlassConfig} config The settings given.
 * @returns {typeof RAIN_DEFAULTS & RainOnGlassConfig} The settings to draw with.
 */
export function rainSettings(config) {
	const d = RAIN_DEFAULTS;
	return {
		...config,
		rain: clamp01(config.rain ?? d.rain),
		blur: clamp01(config.blur ?? d.blur),
		fog: clamp01(config.fog ?? d.fog),
		speed: config.speed ?? d.speed,
		interactive: config.interactive ?? d.interactive,
		tint: config.tint ?? d.tint,
		bokeh: clamp01(config.bokeh ?? d.bokeh),
	};
}

/**
 * What moves on the glass, apart from the drops themselves.
 *
 * @typedef {object} Pane
 * @property {(canvas: { width: number, height: number }) => import('./rain-on-glass/wipe.js').Wipe} refog Fogs all of
 *   it, for a canvas of a new size; gives the new grid of where it is wiped.
 * @property {(dt: number, still: boolean) => boolean} step Wipes it where the pointer has been and lets the fog back over
 *   `dt` seconds; true when the grid changed.
 * @property {(dt: number, still: boolean) => number} fade Fades the picture in over `dt` seconds (at once for a still
 *   frame); gives how far in it is, 0–1, eased.
 * @property {(now: number, still: boolean) => number} time The rain's clock at a frame's time (ms), seconds.
 */

/**
 * Watches the glass in an element.
 *
 * @param {HTMLElement} el The element.
 * @param {ReturnType<typeof rainSettings>} settings The settings, filled in.
 * @returns {Pane} The glass.
 */
export function rainPane(el, { interactive, speed }) {
	const strokes = trail(el, { step: 0.01, max: 24 });
	const start = frameNow();
	let wipe = createWipe(1, 1);
	let shown = 0;
	return {
		refog({ width, height }) {
			wipe = createWipe(WIPE_CELLS, Math.min(240, Math.max(12, Math.round((WIPE_CELLS * height) / width))));
			return wipe;
		},
		step(dt, still) {
			if (interactive && !still) {
				const radius = BRUSH / Math.max(1, el.clientHeight);
				for (const p of strokes.read(dt)) wipe.stamp(p.x, p.y, radius);
			}
			return wipe.settle(dt);
		},
		fade(dt, still) {
			shown = still ? 1 : Math.min(1, shown + dt / FADE);
			return shown * shown * (3 - 2 * shown);
		},
		time: (now, still) => OPENING + (still ? 0 : ((now - start) / 1000) * speed),
	};
}

/**
 * Starts rain on glass on an element: a canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {RainOnGlassConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function rainOnGlass(el, config) {
	const c = rainSettings(config);
	const pane = rainPane(el, c);
	let colors = pickColors(config, []);
	/** @type {HTMLImageElement | null} */
	let photo = null;
	/** @type {WebGLTexture | null} */
	let softTexture = null;
	/** @type {WebGLTexture | null} */
	let photoTexture = null;
	/** @type {WebGLTexture | null} */
	let wipeTexture = null;
	/** Where the glass is wiped. */
	let wipe = createWipe(1, 1);
	let stopped = false;

	const { stage, stop } = createStage(el, {
		fragment: FRAG,
		setup({ gl, uniform }) {
			gl.uniform1i(uniform('uPhoto'), 0);
			gl.uniform1i(uniform('uSoft'), 1);
			gl.uniform1i(uniform('uWipe'), 2);
			gl.uniform1f(uniform('uRain'), c.rain);
			gl.uniform1f(uniform('uFog'), c.fog);
			gl.uniform1f(uniform('uClearBias'), 0.5 + c.blur * 1.5);
			gl.uniform3fv(uniform('uTint'), parseColor(c.tint));
			gl.activeTexture(gl.TEXTURE2);
			wipeTexture = gl.createTexture();
			gl.bindTexture(gl.TEXTURE_2D, wipeTexture);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
			return () => [photoTexture, softTexture, wipeTexture].forEach((t) => gl.deleteTexture(t));
		},
		resize(s) {
			s.gl.uniform1f(s.uniform('uUnit'), s.ratio * UNIT);
			fit(s);
			wipe = pane.refog(s.canvas);
			upload(s.gl, true);
		},
		uniforms({ gl, uniform, still }, now, dt) {
			const show = photo ? pane.fade(dt, still) : 0;
			if (show === 1) el.dataset.drawn = '';
			if (pane.step(dt, still)) upload(gl, false);
			gl.uniform1f(uniform('uTime'), pane.time(now, still));
			gl.uniform1f(uniform('uShow'), show);
		},
	});
	if (!stage) return stop;
	const { gl } = stage;

	/**
	 * Sets how the photo is cropped to cover the canvas, once it has loaded.
	 *
	 * @param {import('./stage.js').Stage} s The stage.
	 */
	function fit(s) {
		if (!photo) return;
		s.gl.useProgram(s.program);
		s.gl.uniform2fv(s.uniform('uCover'), coverScale(photo.width / photo.height, s.canvas.width / s.canvas.height));
	}

	/**
	 * Puts the wipe grid on the GPU.
	 *
	 * @param {import('./gl.js').GL} gl The context.
	 * @param {boolean} fresh The grid is new (a new size): allocate the texture again.
	 */
	function upload(gl, fresh) {
		gl.activeTexture(gl.TEXTURE2);
		gl.bindTexture(gl.TEXTURE_2D, wipeTexture);
		gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
		if (fresh) gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, wipe.width, wipe.height, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, wipe.bytes);
		else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, wipe.width, wipe.height, gl.LUMINANCE, gl.UNSIGNED_BYTE, wipe.bytes);
	}

	/** Makes the soft, bokeh'd copy of the photo in the current colours and puts it on the GPU. */
	function soften() {
		if (!photo) return;
		gl.activeTexture(gl.TEXTURE1);
		gl.deleteTexture(softTexture);
		softTexture = imageTexture(gl, backdrop(photo, { ...c, colors }));
	}

	loadImage(config.src)
		.then((img) => {
			if (stopped) return;
			photo = img;
			gl.activeTexture(gl.TEXTURE0);
			photoTexture = imageTexture(gl, photoCopy(img), { mipmap: true });
			soften();
			fit(stage);
			if (stage.still) stage.redraw();
		})
		.catch((error) => {
			console.warn('[effects-astro]', error);
			stop();
		});

	const unwatch = watchColors(el, (next) => {
		colors = next.colors;
		soften();
		if (stage.still) stage.redraw();
	});
	return () => {
		stopped = true;
		stop();
		unwatch();
		delete el.dataset.drawn;
	};
}

/**
 * The photo as it is put on the GPU: itself, or a copy scaled down on a canvas when it is larger than any screen needs.
 *
 * @param {HTMLImageElement} photo The photo.
 * @returns {HTMLImageElement | HTMLCanvasElement} It, or its smaller copy.
 */
export function photoCopy(photo) {
	const scale = LARGEST / Math.max(photo.width, photo.height);
	if (scale >= 1) return photo;
	const canvas = document.createElement('canvas');
	canvas.width = Math.round(photo.width * scale);
	canvas.height = Math.round(photo.height * scale);
	canvas.getContext('2d')?.drawImage(photo, 0, 0, canvas.width, canvas.height);
	return canvas;
}

/**
 * Clamps a number to 0–1.
 *
 * @param {number} n The number.
 * @returns {number} It, clamped.
 */
function clamp01(n) {
	return Math.min(1, Math.max(0, n));
}
