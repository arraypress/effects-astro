/**
 * @module @arraypress/effects-astro/dot-canvas
 *
 * A canvas of one pixel a dot, scaled up over its element with square
 * pixels, for the effects drawn in square dots: the shader runs once a dot
 * rather than once a screen pixel. Shared by DitherField and PixelHorizon.
 */

/** The styles it writes on the canvas. */
const STYLES = ['width', 'height', 'image-rendering'];

/**
 * @typedef {object} DotCanvas
 * @property {number} scale The stage's `scale`: a pixel a dot.
 * @property {(canvas: HTMLCanvasElement) => [number, number]} fit For the `resize` of a stage with `ownSize`:
 *   sizes its canvas to the element in whole dots, and returns the element's own size in dots, which may end part of
 *   the way through one.
 * @property {(canvas: HTMLCanvasElement | null) => void} clear Takes its styles off the canvas again.
 */

/**
 * Lays an element out in dots.
 *
 * @param {HTMLElement} el The element.
 * @param {number} dot A dot's side in CSS px (rounded to whole screen pixels, at least one).
 * @returns {DotCanvas} What sizes its canvas.
 */
export function dotCanvas(el, dot) {
	const native = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
	// Whole screen pixels a dot, so the scaled-up pixels are all the same size.
	const css = Math.max(1, Math.round(dot * native)) / native;
	return {
		scale: 1 / (css * Math.min(native, 2)),
		fit(canvas) {
			// The element in dots; the canvas rounds up and runs past it (clipped), so every dot is whole.
			const w = Math.max(1, el.clientWidth / css);
			const h = Math.max(1, el.clientHeight / css);
			canvas.width = Math.ceil(w);
			canvas.height = Math.ceil(h);
			canvas.style.imageRendering = 'pixelated';
			canvas.style.width = `${canvas.width * css}px`;
			canvas.style.height = `${canvas.height * css}px`;
			return [w, h];
		},
		clear(canvas) {
			for (const name of STYLES) canvas?.style.removeProperty(name);
		},
	};
}
