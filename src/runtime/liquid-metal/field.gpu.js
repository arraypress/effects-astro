/**
 * @module @arraypress/effects-astro/liquid-metal/field.gpu
 *
 * The logo's distance field on the GPU. It arrives as bytes (../shape.js),
 * whose steps the rounded edge's slope would show as stripes, so it is
 * blurred into fine numbers (../fine.gpu.js), where the steps become smooth
 * ramps.
 */

import { createPass } from '../gpu-pass.js';
import { createGpuFeedback } from '../gpu-feedback.js';
import { gpuBytes } from '../gpu-texture.js';
import { FINE_FORMAT } from '../fine.gpu.js';
import { SMOOTH } from './shaders.gpu.js';

/**
 * @typedef {object} Field
 * @property {(bytes: Uint8Array, width: number, height: number) => void} upload
 *   Takes a new field (one byte a pixel, rows from the top) and smooths it; between frames only.
 * @property {() => GPUTextureView} view The field: bind it again after an `upload`.
 * @property {() => void} destroy Frees its textures and buffers.
 */

/**
 * Sets up the field, empty (all outside) until the first upload.
 *
 * @param {import('../gpu.js').Gpu} gpu The device.
 * @returns {Promise<Field>} The field, its shader compiled.
 */
export async function createField(gpu) {
	const [smooth, blur] = await Promise.all([
		createGpuFeedback(gpu, { format: FINE_FORMAT }),
		createPass(gpu, { code: SMOOTH, uniforms: { along: 'vec2f' }, textures: { source: 'linear' }, format: FINE_FORMAT }),
	]);
	const bytes = gpuBytes(gpu, { channels: 1 });
	smooth.resize(1, 1);

	/**
	 * One blur pass.
	 *
	 * @param {GPUCommandEncoder} encoder What it is recorded into.
	 * @param {GPUTextureView} source What is blurred.
	 * @param {[number, number]} along One pixel along it.
	 */
	const pass = (encoder, source, along) => {
		blur.set({ along });
		blur.bind({ source });
		smooth.draw(encoder, 0, (render) => blur.draw(render));
	};

	return {
		upload(field, width, height) {
			bytes.write(field, width, height);
			smooth.resize(width, height);
			gpu.run((encoder) => {
				pass(encoder, bytes.view, [1, 0]);
				pass(encoder, smooth.view(), [0, 1]);
			});
		},
		view: () => smooth.view(),
		destroy() {
			for (const made of [bytes, smooth, blur]) made.destroy();
		},
	};
}
