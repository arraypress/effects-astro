/**
 * @module @arraypress/effects-astro/bayer
 *
 * The 8×8 Bayer ordered-dither threshold, built from the 2×2 matrix at
 * three scales so it needs no table: the JavaScript half of ./wgsl.js's
 * `WGSL_BAYER`, which gives the same values. Shared by DitherField and
 * DitherGradient.
 */

/**
 * The fractional part.
 *
 * @param {number} n A number.
 * @returns {number} `n − floor(n)`, 0–1.
 */
const fract = (n) => n - Math.floor(n);

/**
 * The 8×8 Bayer threshold at a dot (the shader's `bayer8`): the classic
 * ordered-dither matrix, 0/64 to 63/64.
 *
 * @param {number} x The dot's column (any integer; it repeats every 8).
 * @param {number} y The dot's row.
 * @returns {number} The threshold, 0–63/64.
 */
export function bayer(x, y) {
	/**
	 * The 2×2 matrix (0, 2 / 3, 1 over 4) by a cell's parity.
	 *
	 * @param {number} a Column.
	 * @param {number} b Row.
	 * @returns {number} 0, 0.25, 0.5 or 0.75.
	 */
	const two = (a, b) => fract(a * 0.5 + b * b * 0.75);
	const ax = ((Math.floor(x) % 8) + 8) % 8;
	const ay = ((Math.floor(y) % 8) + 8) % 8;
	return two(ax, ay) + two(Math.floor(ax / 2), Math.floor(ay / 2)) * 0.25 + two(Math.floor(ax / 4), Math.floor(ay / 4)) * 0.0625;
}
