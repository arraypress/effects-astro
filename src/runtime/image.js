/**
 * @module @arraypress/effects-astro/image
 *
 * Pictures for the effects: loading one, and fitting it to a canvas the way
 * CSS `object-fit: cover` does. ./texture.js puts one on the GPU.
 */

import { track } from './loop.js';

/**
 * Loads and decodes an image, asking for CORS so a WebGPU texture may read
 * it (same origin, or served with Access-Control-Allow-Origin).
 *
 * @param {string} src Its URL.
 * @returns {Promise<HTMLImageElement>} The image, decoded.
 * @throws {Error} When it cannot be loaded or decoded.
 */
export function loadImage(src) {
	const img = new Image();
	img.crossOrigin = 'anonymous';
	img.src = src;
	return track(
		img.decode().then(
			() => img,
			() => {
				throw new Error(`Could not load ${src}`);
			},
		),
	);
}

/**
 * How to scale texture coordinates so a picture covers a box without
 * stretching, cropping the overflow evenly (CSS `object-fit: cover`).
 * Pass it to `coverUv` in WGSL_COVER.
 *
 * @param {number} imageAspect The picture's width over its height.
 * @param {number} boxAspect The box's width over its height.
 * @returns {[number, number]} The scale for x and y, each at most 1.
 */
export function coverScale(imageAspect, boxAspect) {
	return boxAspect > imageAspect ? [1, imageAspect / boxAspect] : [boxAspect / imageAspect, 1];
}
