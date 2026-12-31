/**
 * @module @arraypress/effects-astro/gpu-texture
 *
 * Pictures on the GPU: an image, canvas or video as a texture, with smaller
 * copies of itself (mipmaps) when it is drawn much smaller than it is, or
 * read softly on purpose. WebGPU makes no mipmaps itself: each is the last
 * one drawn at half its size.
 *
 * A texture's first row is the picture's top, and so is a drawn one's: `uv`
 * runs down from the top left everywhere.
 */

import { createPass, onto } from './gpu-pass.js';

/** What pictures are kept as: the bytes they come in, read as they are (the effects work in sRGB, as CSS does). */
const FORMAT = 'rgba8unorm';

/** One mipmap from the last: the four pixels under each, averaged by reading where they meet. */
const HALVE = `
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let size = vec2f(textureDimensions(last)) * u.share;
	return textureSampleLevel(last, lastSampler, pos.xy / size, 0.0);
}
`;

/**
 * @typedef {object} Picture
 * @property {GPUTextureView} view What a pass binds.
 * @property {number} width Its width in pixels.
 * @property {number} height Its height in pixels.
 * @property {() => void} destroy Frees it.
 */

/**
 * Puts a picture on the GPU.
 *
 * @param {import('./gpu.js').Gpu} gpu The device.
 * @param {HTMLImageElement | HTMLCanvasElement | HTMLVideoElement | ImageBitmap | OffscreenCanvas} source The picture, loaded.
 * @param {{ mipmap?: boolean }} [options] `mipmap` for a picture drawn much smaller than it is, or read with a bias.
 * @returns {Promise<Picture>} It.
 */
export async function gpuImage(gpu, source, { mipmap = false } = {}) {
	const { device } = gpu;
	const width = 'naturalWidth' in source ? source.naturalWidth : 'videoWidth' in source ? source.videoWidth : source.width;
	const height = 'naturalHeight' in source ? source.naturalHeight : 'videoHeight' in source ? source.videoHeight : source.height;
	const levels = mipmap ? 1 + Math.floor(Math.log2(Math.max(width, height))) : 1;
	const texture = device.createTexture({
		size: [width, height],
		format: FORMAT,
		mipLevelCount: levels,
		usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
	});
	// straight (not premultiplied) colour, as WebGL's texImage2D gives by default
	device.queue.copyExternalImageToTexture({ source }, { texture }, [width, height]);
	if (levels > 1) await halve(gpu, texture, levels);
	return { view: texture.createView(), width, height, destroy: () => texture.destroy() };
}

/**
 * Fills a texture's mipmaps from its full size.
 *
 * @param {import('./gpu.js').Gpu} gpu The device.
 * @param {GPUTexture} texture The texture, its first level drawn.
 * @param {number} levels How many levels it has.
 */
async function halve(gpu, texture, levels) {
	const pass = await createPass(gpu, { code: HALVE, uniforms: { share: 'vec2f' }, textures: { last: 'linear' }, format: FORMAT });
	/** One level by itself. */
	const level = (/** @type {number} */ i) => texture.createView({ baseMipLevel: i, mipLevelCount: 1 });
	gpu.run((encoder) => {
		for (let i = 1; i < levels; i++) {
			/** A side's length at a level over its length at the one before. */
			const share = (/** @type {number} */ side) => Math.max(1, side >> i) / Math.max(1, side >> (i - 1));
			pass.set({ share: [share(texture.width), share(texture.height)] });
			pass.bind({ last: level(i - 1) });
			const render = onto(encoder, level(i));
			pass.draw(render);
			render.end();
		}
	});
	pass.destroy();
}
