/**
 * Just enough of a browser and a GPU to run a WebGPU effect under Node: an
 * element with a canvas, and a device that draws nothing but remembers what
 * it was given and checks it the way the real one would.
 */

/** Each name a shader declares for a binding, by its number. */
export const bindingsOf = (code) => [...code.matchAll(/@group\(0\) @binding\((\d+)\) var(?:<uniform>)? (\w+)/g)].map((m) => [Number(m[1]), m[2]]);
/** The settings a shader declares, and the ones it reads. */
export const uniformsOf = (code) => ({
	declared: [...(/struct Uniforms \{([^}]*)\}/.exec(code)?.[1] ?? '').matchAll(/(\w+):/g)].map((m) => m[1]),
	read: [...new Set([...code.replace(/\/\/[^\n]*/g, '').matchAll(/(?<![\w.])u\.(\w+)/g)].map((m) => m[1]))],
});

const nothing = () => {};
/** A 2D context that draws nothing: what is set on it is kept, and every method does nothing. */
const paper = () => new Proxy({}, { get: (kept, name) => kept[name] ?? nothing });

/** Puts the fake in place; returns what it saw. `off` for a browser without WebGPU, `none` for one with no adapter. */
export function fakeBrowser({ off = false, none = false } = {}) {
	const seen = { shaders: [], pipelines: 0, draws: [], writes: [], submits: 0, live: new Set(), devices: [], warnings: [], configured: 0 };
	const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
	/** Something that must be destroyed. */
	const made = (what) => {
		const thing = { ...what, destroyed: false, destroy() { thing.destroyed = true; seen.live.delete(thing); } };
		seen.live.add(thing);
		return thing;
	};
	const device = () => {
		let lose = nothing;
		const d = {
			lost: new Promise((r) => (lose = r)),
			lose: () => lose({ reason: 'unknown' }),
			addEventListener: nothing,
			queue: {
				submit: () => seen.submits++,
				writeBuffer: (buffer, at, data) => seen.writes.push({ buffer, bytes: new Uint8Array(data.buffer ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data.slice(0)) }),
				copyExternalImageToTexture: nothing,
				writeTexture: ({ texture }, data, { bytesPerRow }, [width, height]) => {
					if (texture.destroyed) throw new Error('written to something destroyed');
					if (width > texture.width || height > texture.height || data.byteLength < bytesPerRow * height) throw new Error('the bytes do not fit the texture');
				},
			},
			createShaderModule: ({ code }) => (seen.shaders.push(code), { code }),
			createSampler: (o) => ({ sampler: o }),
			createBindGroupLayout: ({ entries }) => ({ entries }),
			createPipelineLayout: ({ bindGroupLayouts }) => ({ layouts: bindGroupLayouts }),
			createRenderPipelineAsync: async (o) => {
				seen.pipelines++;
				const code = o.fragment.module.code;
				const wanted = bindingsOf(code).map(([n]) => n);
				const given = o.layout.layouts[0].entries.map((e) => e.binding);
				if (wanted.join() !== given.join()) throw new Error(`layout ${given} for bindings ${wanted}`);
				return { code, format: o.fragment.targets[0].format };
			},
			createBuffer: ({ size }) => made({ size }),
			createTexture: ({ size, mipLevelCount = 1 }) => { const t = made({ width: size[0], height: size[1], mipLevelCount }); t.createView = () => ({ texture: t }); return t; },
			createBindGroup: ({ layout, entries }) => {
				if (entries.length !== layout.entries.length) throw new Error('a binding is missing');
				for (const { binding, resource } of entries) if (!resource) throw new Error(`binding ${binding} is not set`);
				return { entries };
			},
			createCommandEncoder: () => ({
				finish: nothing,
				beginRenderPass: ({ colorAttachments }) => {
					let pipeline, group;
					return {
						setPipeline: (p) => (pipeline = p),
						setBindGroup: (_n, g) => (group = g),
						setVertexBuffer: nothing,
						end: nothing,
						draw: (vertices, instances) => {
							for (const { resource } of group.entries) if (resource.texture?.destroyed || resource.buffer?.destroyed) throw new Error('drawn with something destroyed');
							seen.draws.push({ code: pipeline.code, group, vertices, instances, target: colorAttachments[0].view });
						},
					};
				},
			}),
		};
		seen.devices.push(d);
		return d;
	};
	define('navigator', off ? {} : { gpu: { getPreferredCanvasFormat: () => 'bgra8unorm', requestAdapter: async () => (none ? null : { limits: { maxTextureDimension2D: 16384 }, requestDevice: async () => device() }) } });
	define('GPUShaderStage', { VERTEX: 1, FRAGMENT: 2 });
	define('GPUBufferUsage', { COPY_DST: 8, VERTEX: 32, UNIFORM: 64 });
	define('GPUTextureUsage', { COPY_DST: 2, TEXTURE_BINDING: 4, RENDER_ATTACHMENT: 16 });
	class Observer { constructor(told) { this.told = told; } observe() {} unobserve() {} disconnect() {} }
	for (const name of ['ResizeObserver', 'IntersectionObserver', 'MutationObserver']) define(name, Observer);
	define('Image', class { naturalWidth = 1000; naturalHeight = 800; async decode() { if (/missing/.test(this.src)) throw new Error('no'); } });
	/** What the page listens to, by event. */
	const heard = new Map();
	seen.fire = (type, event) => { for (const told of [...(heard.get(type) ?? [])]) told(event); };
	define('document', { hidden: false, documentElement: { addEventListener: nothing }, addEventListener: (type, told) => heard.set(type, (heard.get(type) ?? new Set()).add(told)), removeEventListener: (type, told) => heard.get(type)?.delete(told), createElement: () => ({ width: 0, height: 0, style: {}, getContext: paper }) });
	define('requestAnimationFrame', nothing);
	console.warn = (...args) => seen.warnings.push(args.map(String).join(' '));
	return seen;
}

/** An element with a canvas in it, as a card is. */
export function fakeElement(width = 240, height = 300) {
	const context = { configured: 0, configure() { this.configured++; }, unconfigure() { this.configured = 0; }, getCurrentTexture: () => ({ createView: () => ({ canvas: true }) }) };
	const el = {
		clientWidth: width, clientHeight: height, dataset: {}, context,
		canvas: { width: 0, height: 0, style: { removeProperty: nothing }, getContext: (kind) => (kind === 'webgpu' ? context : null), remove() { el.canvas = null; } },
		querySelector: () => el.canvas,
		contains: () => false,
		getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
	};
	return el;
}

/** Long enough for whatever has been started to finish starting. */
export const settle = () => new Promise((r) => setTimeout(r, 20));
