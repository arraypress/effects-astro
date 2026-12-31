/**
 * @module @arraypress/effects-astro/canvas2d
 *
 * The set-up every Canvas 2D effect shares (the GPU ones have stage.js):
 * the element's canvas kept its size at up to twice the pixel ratio,
 * frames from the page's one loop while it is near the screen, one still
 * frame with prefers-reduced-motion (redrawn on resize), and a grain tile
 * for texturing strokes.
 *
 * A canvas holds one kind of context for life, so when the element's
 * canvas has already been claimed for WebGPU (a host that makes one canvas
 * for whichever effect it shows), a fresh canvas takes its place, with
 * its attributes, and the host's goes back when the effect stops. An
 * element with no canvas gets one.
 */

import { prefersReducedMotion } from './device.js';
import { animate, frameNow } from './loop.js';
import { seededRandom } from './random.js';

/**
 * @typedef {object} Canvas2D
 * @property {CanvasRenderingContext2D} ctx The context, scaled so units are CSS px.
 * @property {HTMLCanvasElement} canvas The canvas.
 * @property {number} width The element's width, CSS px.
 * @property {number} height The element's height, CSS px.
 * @property {number} dpr The canvas's pixels per CSS px (the device's, up to 2).
 * @property {boolean} still True with prefers-reduced-motion.
 */

/**
 * The element's canvas, ready for 2D drawing: its first canvas, or a
 * fresh one in its place when that one is already claimed for another
 * kind of context (WebGPU), or a fresh one added when it has none.
 *
 * @param {HTMLElement} el The element.
 * @returns {{ canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D | null, release: () => void }} The canvas, its context and a function that puts the element's own canvas back.
 */
export function claimCanvas(el) {
	const found = el.querySelector('canvas');
	const ctx = found?.getContext('2d', { alpha: true });
	if (found && ctx) return { canvas: found, ctx, release: () => {} };
	const canvas = document.createElement('canvas');
	if (found) {
		for (const { name, value } of found.attributes) canvas.setAttribute(name, value);
		found.replaceWith(canvas);
	} else el.append(canvas);
	return {
		canvas,
		ctx: canvas.getContext('2d', { alpha: true }),
		release: () => (found ? canvas.replaceWith(found) : canvas.remove()),
	};
}

/**
 * Starts a Canvas 2D effect on an element (its first canvas is drawn into,
 * or one in its place: see claimCanvas).
 *
 * @param {HTMLElement} el The element.
 * @param {object} options The effect.
 * @param {(c: Canvas2D, now: number, dt: number) => void} options.draw Draws a frame (`now` ms, `dt` seconds).
 * @param {(c: Canvas2D) => void} [options.resize] After the canvas is resized.
 * @returns {{ c: Canvas2D | null, stop: () => void }} The canvas (null without a 2D context) and a function that stops it.
 */
export function createCanvas2D(el, options) {
	const { canvas, ctx, release } = claimCanvas(el);
	if (!ctx) {
		release();
		return { c: null, stop: () => {} };
	}
	/** @type {Canvas2D} */
	const c = { ctx, canvas, width: 0, height: 0, dpr: 1, still: prefersReducedMotion() };

	/** An export's pixel ratio while it holds the effect (0: not held). */
	let exportRatio = 0;
	/** Sizes the canvas to the element. */
	const size = () => {
		c.dpr = exportRatio || Math.min(window.devicePixelRatio || 1, 2);
		c.width = Math.max(1, el.clientWidth);
		c.height = Math.max(1, el.clientHeight);
		canvas.width = Math.floor(c.width * c.dpr);
		canvas.height = Math.floor(c.height * c.dpr);
		ctx.setTransform(c.dpr, 0, 0, c.dpr, 0, 0);
		options.resize?.(c);
		if (c.still) options.draw(c, frameNow(), 0);
	};
	const resizer = new ResizeObserver(size);
	resizer.observe(el);
	size();
	const stopLoop = c.still
		? () => {}
		: animate(el, (now, dt) => options.draw(c, now, dt), {
				// held for an export (loop.js holdFrames): drawn at the export's resolution
				hold(on, ratio) {
					exportRatio = on ? ratio : 0;
					size();
				},
			});
	return {
		c,
		stop: () => {
			stopLoop();
			resizer.disconnect();
			release();
		},
	};
}

/**
 * A repeating tile of grey noise, for laying grain over what has been drawn: the same tile every time (seeded), so a
 * recording of an effect is the same frame for frame.
 *
 * @param {CanvasRenderingContext2D} ctx The context the pattern is for.
 * @returns {CanvasPattern | null} The pattern.
 */
export function grainPattern(ctx) {
	const size = 128;
	const tile = document.createElement('canvas');
	tile.width = size;
	tile.height = size;
	const t = tile.getContext('2d');
	if (!t) return null;
	const img = t.createImageData(size, size);
	const rand = seededRandom(0x6a1);
	for (let i = 0; i < img.data.length; i += 4) {
		const v = (rand() * 255) | 0;
		img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
		img.data[i + 3] = 255;
	}
	t.putImageData(img, 0, 0);
	return ctx.createPattern(tile, 'repeat');
}

/**
 * Lays grain over what has been drawn, and only there (source-atop): the
 * strokes get texture, the empty canvas stays empty.
 *
 * @param {Canvas2D} c The canvas.
 * @param {CanvasPattern | null} pattern From grainPattern.
 * @param {number} amount How strong, 0–1.
 * @param {boolean} [shimmer=false] Shift the grain each call, so it moves like film rather than sitting still.
 */
export function grainOnto(c, pattern, amount, shimmer = false) {
	if (!pattern || amount <= 0) return;
	const { ctx } = c;
	ctx.save();
	ctx.globalCompositeOperation = 'source-atop';
	ctx.globalAlpha = amount;
	ctx.fillStyle = pattern;
	if (shimmer) {
		// a new place each frame, from the frame's time (a recording draws the same)
		const k = frameNow() * 0.001;
		const frac = (/** @type {number} */ x) => x - Math.floor(x);
		ctx.translate(frac(Math.sin(k * 127.1) * 43758.5453) * 128, frac(Math.sin(k * 311.7) * 43758.5453) * 128);
	}
	ctx.fillRect(-128, -128, c.width + 128, c.height + 128);
	ctx.restore();
}
