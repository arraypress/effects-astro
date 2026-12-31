/**
 * @module @arraypress/effects-astro/gpu
 *
 * The page's one WebGPU device. Every effect draws with it, each straight
 * into its own canvas, so there is no limit on how many run (WebGL keeps
 * about sixteen contexts) and nothing to copy. It is asked for once, when
 * the first effect starts, and kept.
 *
 * `null` where there is no WebGPU: an effect then leaves its still showing.
 *
 * A device can be lost at any time (the driver restarted, the GPU
 * process crashed, a laptop changed graphics card). Whoever draws hears of it
 * through `onLost`, throws away what it made and asks for the device again: a
 * new one. A GPU that keeps falling over is left alone after a few losses.
 *
 * Shader modules, pipelines, layouts and samplers are kept by their source,
 * so ten cards of one effect compile it once.
 */

/** More losses than this within `LOSS_WINDOW` ms and the page stops asking: something here brings the GPU down. */
const LOSS_LIMIT = 3;
const LOSS_WINDOW = 60_000;
/** The most of the device's own complaints put in the console: a fault in a frame would repeat 60 times a second. */
const COMPLAINTS = 5;

/**
 * @typedef {object} Gpu
 * @property {GPUDevice} device The device.
 * @property {GPUTextureFormat} format The format canvases take here.
 * @property {boolean} lost Whether the device is gone: nothing drawn with it shows any more.
 * @property {number} frame Counts what `run` has sent, so a pass drawn twice in one frame knows (./gpu-pass.js).
 * @property {(told: () => void) => () => void} onLost Calls `told` once if the device is lost; returns how to stop listening.
 * @property {(work: (encoder: GPUCommandEncoder) => void) => void} run Records some work and sends it to the GPU.
 * @property {(kind: string, key: string, make: () => any) => any} keep What was made for a key, made on first use.
 */

/** @type {Promise<Gpu | null> | null} */
let asked = null;
/** When the device was lost, ms, the recent ones. */
/** @type {number[]} */
let losses = [];

/**
 * Whether the browser has WebGPU at all (it may still have no adapter to give).
 *
 * @returns {boolean} True when it is worth asking.
 */
export const hasGpu = () => typeof navigator !== 'undefined' && !!navigator.gpu;

/**
 * The page's device, asked for on the first call.
 *
 * @returns {Promise<Gpu | null>} It, or null without WebGPU, without an adapter, or once the device has been lost too often.
 */
export function getGpu() {
	asked ??= hasGpu() ? open().catch(() => null) : Promise.resolve(null);
	return asked;
}

/**
 * Asks for the adapter and its device.
 *
 * @returns {Promise<Gpu | null>} It, or null without an adapter.
 */
async function open() {
	const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'low-power' });
	if (!adapter) return null;
	// a photo may be wider than the 8192 every device has to take: ask for what this one can
	const device = await adapter.requestDevice({ label: 'effects-astro', requiredLimits: { maxTextureDimension2D: adapter.limits.maxTextureDimension2D } });
	let complaints = 0;
	device.addEventListener('uncapturederror', (event) => {
		if (complaints++ < COMPLAINTS) console.warn('[effects-astro]', event.error.message);
	});
	return openWith(device, navigator.gpu.getPreferredCanvasFormat());
}

/**
 * The device with what is kept for it.
 *
 * @param {GPUDevice} device The device.
 * @param {GPUTextureFormat} format The format canvases take here.
 * @returns {Gpu} It.
 */
function openWith(device, format) {
	/** @type {Set<() => void>} */
	const listeners = new Set();
	/** @type {Map<string, any>} */
	const kept = new Map();
	/** @type {Gpu} */
	const gpu = {
		device,
		format,
		lost: false,
		frame: 0,
		onLost(told) {
			listeners.add(told);
			return () => listeners.delete(told);
		},
		run(work) {
			const encoder = device.createCommandEncoder();
			work(encoder);
			device.queue.submit([encoder.finish()]);
			gpu.frame++;
		},
		keep(kind, key, make) {
			const name = `${kind} ${key}`;
			if (!kept.has(name)) kept.set(name, make());
			return kept.get(name);
		},
	};
	device.lost.then(() => {
		gpu.lost = true;
		kept.clear();
		const now = performance.now();
		losses = [...losses.filter((at) => now - at < LOSS_WINDOW), now];
		// the next to ask gets a new device, unless this one's successors keep going the same way
		asked = losses.length > LOSS_LIMIT ? Promise.resolve(null) : null;
		for (const told of [...listeners]) told();
		listeners.clear();
	});
	return gpu;
}

/**
 * A shader module, compiled once for its source.
 *
 * @param {Gpu} gpu The device.
 * @param {string} code The WGSL.
 * @returns {GPUShaderModule} The module.
 */
export const shaderModule = (gpu, code) => gpu.keep('module', code, () => gpu.device.createShaderModule({ code }));

/**
 * @typedef {'linear' | 'repeat' | 'nearest'} SamplerKind
 */

/**
 * A sampler. `linear` is smooth, between mipmaps too, and stops at the
 * picture's edges; `repeat` is the same on a picture that tiles; `nearest` keeps
 * the pixels square.
 *
 * @param {Gpu} gpu The device.
 * @param {SamplerKind} kind Which.
 * @returns {GPUSampler} The sampler.
 */
export function sampler(gpu, kind) {
	const filter = kind === 'nearest' ? 'nearest' : 'linear';
	const wrap = kind === 'repeat' ? 'repeat' : 'clamp-to-edge';
	return gpu.keep('sampler', kind, () => gpu.device.createSampler({ magFilter: filter, minFilter: filter, mipmapFilter: filter, addressModeU: wrap, addressModeV: wrap }));
}

/**
 * @typedef {object} RoomyBuffer
 * @property {() => GPUBuffer} buffer The buffer now (a new one once it has grown).
 * @property {(data: Float32Array) => void} write Puts the data in it, from its start.
 * @property {() => void} destroy Frees it.
 */

/**
 * A vertex buffer for geometry that changes size from frame to frame: it
 * grows by doubling and never shrinks.
 *
 * @param {Gpu} gpu The device.
 * @param {number} [bytes=65536] Its size to begin with.
 * @returns {RoomyBuffer} The buffer.
 */
export function vertexBuffer(gpu, bytes = 65536) {
	/** @returns {GPUBuffer} A buffer of the size it has reached. */
	const make = () => gpu.device.createBuffer({ size: bytes, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
	let buffer = make();
	return {
		buffer: () => buffer,
		write(data) {
			if (data.byteLength > bytes) {
				while (bytes < data.byteLength) bytes *= 2;
				// commands already sent keep the old one until they are done with it
				buffer.destroy();
				buffer = make();
			}
			gpu.device.queue.writeBuffer(buffer, 0, /** @type {Float32Array<ArrayBuffer>} */ (data));
		},
		destroy: () => buffer.destroy(),
	};
}
