/**
 * @module @arraypress/effects-astro/hash-noise
 *
 * Hashing and noise that the GPU and JavaScript compute alike, so an
 * effect's shader and its JS twin (a text still, a test, a frame worked
 * out on the CPU) agree: Dave Hoskins' Hash without Sine, which brings its
 * input under 1 before it multiplies (32-bit and 64-bit floats then stay in
 * step), gradient noise with a quintic fade on it, and the warped
 * five-octave field the friend's sketches share (ASCII noise, the dither
 * field). Here are the JS functions; the shaders' are ./wgsl.js's
 * `WGSL_HASH33`, `WGSL_GRADIENT_NOISE` and `WGSL_NOISE_FIELD`, by the same
 * names.
 *
 * Hash without Sine is MIT, © 2014 David Hoskins
 * (https://www.shadertoy.com/view/4djSRW).
 */

/**
 * The fractional part.
 *
 * @param {number} n A number.
 * @returns {number} `n − floor(n)`, 0–1.
 */
const fract = (n) => n - Math.floor(n);

/**
 * Hash without Sine, three in and three out (the shader's `hash33`).
 *
 * @param {number} x The first input.
 * @param {number} y The second.
 * @param {number} z The third.
 * @returns {[number, number, number]} Three values, each 0–1.
 */
export function hash33(x, y, z) {
	let a = fract(x * 0.1031);
	let b = fract(y * 0.103);
	let c = fract(z * 0.0973);
	const d = a * (b + 33.33) + b * (a + 33.33) + c * (c + 33.33);
	a += d;
	b += d;
	c += d;
	return [fract((a + b) * c), fract((a + a) * b), fract((b + a) * a)];
}

/**
 * A lattice point's gradient (the shader's `grad`).
 *
 * @param {number} x The point's x.
 * @param {number} y The point's y.
 * @returns {[number, number]} A gradient, each part −1 to 1.
 */
export function grad(x, y) {
	let a = fract(x * 0.1031);
	let b = fract(y * 0.103);
	let c = fract(x * 0.0973);
	const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
	a += d;
	b += d;
	c += d;
	return [-1 + 2 * fract((a + b) * c), -1 + 2 * fract((a + c) * b)];
}

/**
 * Gradient noise with a quintic fade (the shader's `gnoise`).
 *
 * @param {number} x Where, x.
 * @param {number} y Where, y.
 * @returns {number} 0–1.
 */
export function gnoise(x, y) {
	const ix = Math.floor(x);
	const iy = Math.floor(y);
	const fx = x - ix;
	const fy = y - iy;
	const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
	const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
	/**
	 * A corner's gradient dotted with the offset to it.
	 *
	 * @param {[number, number]} g The gradient.
	 * @param {number} dx Offset x.
	 * @param {number} dy Offset y.
	 * @returns {number} The dot product.
	 */
	const dot = (g, dx, dy) => g[0] * dx + g[1] * dy;
	const a = dot(grad(ix, iy), fx, fy);
	const b = dot(grad(ix + 1, iy), fx - 1, fy);
	const c = dot(grad(ix, iy + 1), fx, fy - 1);
	const d = dot(grad(ix + 1, iy + 1), fx - 1, fy - 1);
	const ab = a + (b - a) * ux;
	const cd = c + (d - c) * ux;
	return 0.5 + 0.5 * (ab + (cd - ab) * uy);
}

/**
 * The warped field (the shader's `noiseField`): five octaves of gradient
 * noise, each warped by the sum so far.
 *
 * @param {number} x Where, x.
 * @param {number} y Where, y.
 * @param {number} evo The morphing clock.
 * @param {number} wt The warp's clock (seconds).
 * @returns {number} 0–1, near 0.5 on average.
 */
export function noiseField(x, y, evo, wt) {
	let warp = gnoise(x + wt * 0.04, y + wt * 0.04);
	let v = 0;
	let amp = 0.5;
	let freq = 1;
	for (let i = 0; i < 5; i++) {
		v += amp * gnoise(x * freq + warp * 0.3 + evo * 0.06, y * freq + warp * 0.25 + evo * 0.06);
		amp *= 0.5;
		freq *= 2.07;
		warp = v;
	}
	return v;
}
