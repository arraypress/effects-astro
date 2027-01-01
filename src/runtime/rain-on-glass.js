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
 * under it (the component's), which is what shows without WebGPU. With
 * reduced motion it is one still frame, drops and all.
 */

import { createStage, SLOW_FPS } from './stage.js';
import { gpuBytes, gpuImage } from './texture.js';
import { backdrop } from './rain-on-glass/backdrop.js';
import { SHADER, TEXTURES, UNIFORMS } from './rain-on-glass/shader.js';
import { parseColor } from './color.js';
import { coverScale, loadImage } from './image.js';
import { watchColors } from './mount.js';
import { pickColors } from './palettes.js';
import { trail } from './pointer.js';
import { createWipe } from './rain-on-glass/wipe.js';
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
const RAIN_DEFAULTS = Object.freeze({ rain: 0.6, blur: 0.6, fog: 0.5, speed: 1, interactive: true, tint: '#a3b8cc', bokeh: 0.6 });
/** CSS pixels to a unit of glass, the scale the drops are sized in. */
const UNIT = 720;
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
function rainSettings(config) {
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
function rainPane(el, { interactive, speed }) {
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
 * The photo as it is put on the GPU: itself, or a copy scaled down on a canvas when it is larger than any screen needs.
 *
 * @param {HTMLImageElement} photo The photo.
 * @returns {HTMLImageElement | HTMLCanvasElement} It, or its smaller copy.
 */
function photoCopy(photo) {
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

/** @typedef {import('./texture.js').Bytes} Bytes */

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
	/** The photo, loaded once whatever happens to the device. */
	/** @type {Promise<HTMLImageElement> | null} */
	let loading = null;
	let photoAspect = 1;
	/** Where the glass is wiped: the grid, and its picture on the device there is now. */
	let wipe = /** @type {import('./rain-on-glass/wipe.js').Wipe | null} */ (null);
	let wiped = /** @type {Bytes | null} */ (null);
	/** Makes the photo's soft copy again, in the colours there are now; null while there is no device. */
	let soften = /** @type {(() => void) | null} */ (null);

	const { stage, stop } = createStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		textures: TEXTURES,
		fps: SLOW_FPS, // drops creep and run in fits: every other frame of a 60 Hz screen is as smooth to the eye
		async setup({ gpu, set, bind, keep }) {
			set({ rain: c.rain, fog: c.fog, clearBias: 0.5 + c.blur * 1.5, tint: parseColor(c.tint) });
			const photo = await (loading ??= loadImage(c.src));
			photoAspect = photo.width / photo.height;
			const sharp = keep(await gpuImage(gpu, photoCopy(photo), { mipmap: true }));
			const soft = keep(gpuBytes(gpu));
			soften = () => {
				const { data, width, height } = backdrop(photo, { ...c, colors });
				soft.write(data, width, height);
			};
			soften();
			wiped = keep(gpuBytes(gpu, { channels: 1 }));
			bind({ photo: sharp.view, softCopy: soft.view, wiped: wiped.view });
			return () => {
				soften = null;
				// the canvas is clear again: the photo under it shows
				delete el.dataset.drawn;
			};
		},
		resize({ set, bind, canvas, ratio }) {
			set({ unit: ratio * UNIT, cover: coverScale(photoAspect, canvas.width / canvas.height) });
			wipe = pane.refog(canvas);
			if (wiped?.write(wipe.bytes, wipe.width, wipe.height)) bind({ wiped: wiped.view });
		},
		frame({ set, still }, now, dt) {
			const show = pane.fade(dt, still);
			if (show === 1 && !('drawn' in el.dataset)) el.dataset.drawn = '';
			if (pane.step(dt, still) && wipe) wiped?.write(wipe.bytes, wipe.width, wipe.height);
			set({ time: pane.time(now, still), show });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		colors = next.colors;
		soften?.();
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
