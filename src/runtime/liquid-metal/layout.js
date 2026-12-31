/**
 * @module @arraypress/effects-astro/liquid-metal/layout
 *
 * Where the liquid metal's logo sits on its canvas, how its edges are
 * rounded there, and its shape as a distance field.
 */

import { isMobileGpu } from '../device.js';
import { drawShape, distanceField, blurField } from '../shape.js';

/** Where the logo sits by default: the right half, so copy can sit on the left. */
const AREA = { x: 0.46, y: 0.08, width: 0.5, height: 0.84 };
/** The margin round the logo the simulation covers (room for swells and droplets), a share of its smaller side. */
const MARGIN = 0.14;
/** The rounded edge's width, a share of the logo's height. */
const BEVEL = 0.07;
/** The distance field's width at most, pixels: it is smooth, so blending between its pixels does the rest. */
const FIELD = 1024;

/**
 * The logo's box: its area (scaled by `size` about its middle), grown by a
 * margin for the swells and droplets, and kept on the canvas.
 *
 * @param {{ x: number, y: number, width: number, height: number }} area Where the logo sits, 0–1 from the top left.
 * @param {number} size How much of its area it fills.
 * @param {number} width The canvas's width, pixels.
 * @param {number} height The canvas's height, pixels.
 * @returns {{ left: number, top: number, width: number, height: number, shape: { x: number, y: number, width: number, height: number } }}
 *   The box in canvas pixels from the top left, and the logo's area as a share of the box.
 */
export function logoBox(area, size, width, height) {
	const cx = (area.x + area.width / 2) * width;
	const cy = (area.y + area.height / 2) * height;
	const w = area.width * width * size;
	const h = area.height * height * size;
	const margin = Math.min(w, h) * MARGIN;
	const left = Math.max(0, Math.floor(cx - w / 2 - margin));
	const top = Math.max(0, Math.floor(cy - h / 2 - margin));
	const boxWidth = Math.max(1, Math.min(width, Math.ceil(cx + w / 2 + margin)) - left);
	const boxHeight = Math.max(1, Math.min(height, Math.ceil(cy + h / 2 + margin)) - top);
	return {
		left,
		top,
		width: boxWidth,
		height: boxHeight,
		shape: { x: (cx - w / 2 - left) / boxWidth, y: (cy - h / 2 - top) / boxHeight, width: w / boxWidth, height: h / boxHeight },
	};
}

/**
 * Everything that follows from the canvas's size.
 *
 * @typedef {object} MetalLayout
 * @property {import('./touch.js').MetalBox} box The logo's box on the canvas.
 * @property {[number, number]} centre The point the reflections sweep from, box heights: the horizon crosses a little above the logo's middle.
 * @property {number} lens How much perspective the face is seen in: its reflection sweeps about a third of the way to the zenith.
 * @property {number} bevel The width of the rounded edge, box heights.
 * @property {number} spread How far the distance field reaches either side of the edge, box heights.
 * @property {number} bulge How far the outline moves per unit of the waves' height.
 * @property {{ x: number, y: number, width: number, height: number }} shape The logo's area, a share of the box.
 * @property {{ width: number, height: number }} field The distance field's size, pixels.
 */

/**
 * Lays the metal out on a canvas.
 *
 * @param {import('../liquid-metal.js').LiquidMetalConfig} config The settings.
 * @param {{ width: number, height: number }} canvas The canvas's size, pixels.
 * @returns {MetalLayout} The layout.
 */
export function metalLayout(config, canvas) {
	const fit = logoBox(config.area ?? AREA, config.size ?? 1, canvas.width, canvas.height);
	const { shape } = fit;
	const aspect = fit.width / fit.height;
	const bevel = BEVEL * shape.height * (config.bevel ?? 1);
	const width = Math.min(isMobileGpu() ? FIELD / 2 : FIELD, fit.width);
	return {
		box: {
			x: fit.left / canvas.width,
			y: 1 - (fit.top + fit.height) / canvas.height,
			w: fit.width / canvas.width,
			h: fit.height / canvas.height,
			px: fit.height,
			aspect,
		},
		centre: [(shape.x + shape.width / 2) * aspect, 1 - (shape.y + shape.height * 0.45)],
		lens: 0.6 / shape.height,
		bevel,
		spread: Math.max(bevel * 3, 0.06),
		bulge: bevel * 1.6,
		shape,
		field: { width, height: Math.max(1, Math.round((width * fit.height) / fit.width)) },
	};
}

/**
 * Whether a shape drawn for one layout still does for another. When only
 * the pixel density changed (the stage easing its resolution on a slow
 * GPU), the shape, the surface and the droplets all live in the box, so they
 * stay as they are, unless the field is now too coarse.
 *
 * @param {MetalLayout | null} drawn The layout it was drawn for; null for none yet.
 * @param {MetalLayout} next The new layout.
 * @returns {boolean} Whether it does.
 */
export function sameShape(drawn, next) {
	if (!drawn) return false;
	/**
	 * Where a layout's box is, to a thousandth of the canvas.
	 *
	 * @param {MetalLayout} layout The layout.
	 * @returns {string} Its place, to compare.
	 */
	const place = ({ box }) => [box.x, box.y, box.w, box.h].map((v) => v.toFixed(3)).join();
	return place(drawn) === place(next) && next.field.width <= drawn.field.width * 1.25;
}

/**
 * Draws the logo and measures it: its distance field, a byte a pixel, rows from the top, half way at the edge.
 *
 * @param {import('../liquid-metal.js').LiquidMetalConfig} config The settings: what the logo is.
 * @param {MetalLayout} layout The layout.
 * @returns {Promise<Uint8Array>} The field.
 * @throws {Error} When an image cannot be loaded.
 */
export async function metalShape(config, { shape, spread, field: { width, height } }) {
	const mask = await drawShape({ text: config.text, font: config.font, src: config.src, area: shape, padding: 0.06 }, width, height);
	return blurField(distanceField(mask, Math.max(2, Math.round(spread * height))), width, height, width / 400);
}
