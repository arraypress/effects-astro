/**
 * @module @arraypress/effects-astro/gpu-feedback
 *
 * A picture that fades a little every frame while new things are drawn
 * into it, so whatever moves leaves a trail: the WebGPU twin of
 * ./feedback.js. Two textures take turns: each frame the last is laid into the
 * other, dimmed, and the effect draws on top, in one render pass. With a fade
 * of 0 it is simply two textures to draw through in turn (a blur, a field
 * worked on in steps).
 *
 * Always in half floats, which every WebGPU device can draw into, blend
 * and read smoothly; `rg16float` for a field of two numbers is half the
 * memory. A very small floor is taken off with each fade, so a trail ends
 * rather than lingering for ever.
 */

import { createPass, onto } from './gpu-pass.js';

/** The fade: the last frame, dimmed and floored. */
const FADE = `
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	return max(textureLoad(last, vec2i(pos.xy), 0) * u.fade - u.floor, vec4f(0.0));
}
`;

/**
 * @typedef {object} GpuFeedback
 * @property {(width: number, height: number) => void} resize Sizes it for a canvas of that many pixels (at its `scale`), cleared.
 * @property {(encoder: GPUCommandEncoder, fade: number, add: (render: GPURenderPassEncoder) => void) => void} draw One
 *   frame: the last, times `fade` (0 clears, 1 keeps everything), then `add` draws on top.
 * @property {() => GPUTextureView} view The latest frame.
 * @property {() => { width: number, height: number }} size Its size in pixels.
 * @property {() => void} destroy Frees its textures and buffers.
 */

/**
 * Makes a feedback buffer. Call its `resize` before drawing.
 *
 * @param {import('./gpu.js').Gpu} gpu The device.
 * @param {object} [options]
 * @param {number} [options.scale=1] Its size as a share of the canvas's.
 * @param {GPUTextureFormat} [options.format='rgba16float'] What it is kept in (passes drawn into it take the same).
 * @param {number} [options.floor=0.0004] What each fade takes off as well.
 * @returns {Promise<GpuFeedback>} The buffer.
 */
export async function createGpuFeedback(gpu, { scale = 1, format = 'rgba16float', floor = 0.0004 } = {}) {
	const fading = await createPass(gpu, { code: FADE, uniforms: { fade: 'f32', floor: 'f32' }, textures: { last: 'linear' }, format });
	fading.set({ floor });
	/** @type {GPUTexture[]} */
	let textures = [];
	/** @type {GPUTextureView[]} */
	let views = [];
	let width = 1;
	let height = 1;
	let current = 0;
	return {
		resize(canvasWidth, canvasHeight) {
			for (const texture of textures) texture.destroy();
			width = Math.max(1, Math.round(canvasWidth * scale));
			height = Math.max(1, Math.round(canvasHeight * scale));
			// a new texture reads as zeros: nothing to clear
			textures = [0, 1].map(() => gpu.device.createTexture({ size: [width, height], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT }));
			views = textures.map((texture) => texture.createView());
		},
		draw(encoder, fade, add) {
			const render = onto(encoder, views[1 - current]);
			if (fade > 0) {
				fading.set({ fade });
				fading.bind({ last: views[current] });
				fading.draw(render);
			}
			add(render);
			render.end();
			current = 1 - current;
		},
		view: () => views[current],
		size: () => ({ width, height }),
		destroy() {
			for (const texture of textures) texture.destroy();
			textures = [];
			fading.destroy();
		},
	};
}
