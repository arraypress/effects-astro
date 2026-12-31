/**
 * @module @arraypress/effects-astro/texture
 *
 * Pictures on the GPU: an image, canvas or video as a texture, with smaller
 * copies of itself (mipmaps) when it is drawn much smaller than it is, or
 * read softly on purpose. WebGPU makes no mipmaps itself: each is the last
 * one drawn at half its size.
 *
 * A texture's first row is the picture's top, and so is a drawn one's: `uv`
 * runs down from the top left everywhere.
 */

import { createPass, onto } from './pass.js';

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
 * @param {HTMLImageElement | HTMLCanvasElement | HTMLVideoElement | ImageBitmap | OffscreenCanvas} source The picture, loaded (an SVG with a width and height of its own).
 * @param {{ mipmap?: boolean }} [options] `mipmap` for a picture drawn much smaller than it is, or read with a bias.
 * @returns {Promise<Picture>} It.
 */
export async function gpuImage(gpu, source, { mipmap = false } = {}) {
	const { device } = gpu;
	const width = 'naturalWidth' in source ? source.naturalWidth : 'videoWidth' in source ? source.videoWidth : source.width;
	const height = 'naturalHeight' in source ? source.naturalHeight : 'videoHeight' in source ? source.videoHeight : source.height;
	// Safari copies a picture some time after it is asked to, and by then an image element's pixels may have made way for
	// another picture's. So an element is decoded into a copy of its own, kept until the GPU has done its work.
	const bitmap = 'naturalWidth' in source ? await createImageBitmap(source, { premultiplyAlpha: 'none' }) : null;
	const levels = mipmap ? 1 + Math.floor(Math.log2(Math.max(width, height))) : 1;
	const halve = levels > 1 ? await halver(gpu) : null;
	// made only now that nothing slow is left to wait for: an effect stopped meanwhile has nothing to free
	const texture = device.createTexture({
		size: [width, height],
		format: FORMAT,
		mipLevelCount: levels,
		usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
	});
	// straight (not premultiplied) colour
	device.queue.copyExternalImageToTexture({ source: bitmap ?? source }, { texture }, [width, height]);
	halve?.(texture, levels);
	await device.queue.onSubmittedWorkDone();
	bitmap?.close();
	return { view: texture.createView(), width, height, destroy: () => texture.destroy() };
}

/**
 * @typedef {object} Bytes
 * @property {GPUTextureView} view What a pass binds now: bind it again after a `write` that changed the size.
 * @property {(data: Uint8Array | Uint8ClampedArray, width: number, height: number) => boolean} write
 *   Replaces what it holds, rows from the top; true when it had to be made again (a new size, so a new `view`). Once
 *   it is freed this does nothing, so an effect stopped while it was still getting ready makes nothing more.
 * @property {() => void} destroy Frees it.
 */

/**
 * A picture made of bytes: a distance field, a mask, a table of numbers. It starts as one empty pixel, so a pass can
 * bind it before there is anything to put in it.
 *
 * @param {import('./gpu.js').Gpu} gpu The device.
 * @param {{ channels?: 1 | 4 }} [options] Bytes a pixel: 1 (read as `.r`) or 4 (the default).
 * @returns {Bytes} It.
 */
export function gpuBytes(gpu, { channels = 4 } = {}) {
	const { device } = gpu;
	/** @type {GPUTexture | undefined} */
	let texture;
	let freed = false;
	/** @type {Bytes} */
	const bytes = {
		view: /** @type {any} */ (null),
		write(data, width, height) {
			if (data.length !== width * height * channels) throw new Error(`${data.length} bytes for ${width} x ${height} x ${channels}`);
			if (freed) return false;
			const fresh = texture?.width !== width || texture.height !== height;
			if (fresh) {
				texture?.destroy();
				texture = device.createTexture({ size: [width, height], format: channels === 1 ? 'r8unorm' : FORMAT, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
				bytes.view = texture.createView();
			}
			device.queue.writeTexture({ texture: /** @type {GPUTexture} */ (texture) }, /** @type {BufferSource} */ (data), { bytesPerRow: width * channels }, [width, height]);
			return fresh;
		},
		destroy() {
			freed = true;
			texture?.destroy();
		},
	};
	bytes.write(new Uint8Array(channels), 1, 1);
	return bytes;
}

/**
 * Gets ready to fill a texture's mipmaps from its full size.
 *
 * @param {import('./gpu.js').Gpu} gpu The device.
 * @returns {Promise<(texture: GPUTexture, levels: number) => void>} Fills them, once: the texture, its first level
 *   drawn, and how many levels it has.
 */
async function halver(gpu) {
	const pass = await createPass(gpu, { code: HALVE, uniforms: { share: 'vec2f' }, textures: { last: 'linear' }, format: FORMAT });
	return (texture, levels) => {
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
	};
}
