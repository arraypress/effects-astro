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
/** A 2D context that draws nothing: what is set on it is kept, every method does nothing, words have a size, and it reads as covered all over. */
const paper = () =>
	new Proxy(
		{
			measureText: () => ({ width: 60, actualBoundingBoxAscent: 70, actualBoundingBoxDescent: 0 }),
			createRadialGradient: () => ({ addColorStop: nothing }),
			getImageData: (_x, _y, width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) }),
		},
		{ get: (kept, name) => kept[name] ?? nothing },
	);

/** Puts the fake in place; returns what it saw. `off` for a browser without WebGPU, `none` for one with no adapter. */
export function fakeBrowser({ off = false, none = false } = {}) {
	const seen = { shaders: [], pipelines: 0, draws: [], writes: [], submits: 0, copied: [], live: new Set(), devices: [], warnings: [], configured: 0 };
	const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
	/** Something that must be destroyed. */
	const made = (what) => {
		const thing = { ...what, destroyed: false, destroy() { thing.destroyed = true; seen.live.delete(thing); } };
		seen.live.add(thing);
		return thing;
	};
	const device = () => {
		let lose = nothing;
		/** The pictures asked for and perhaps not copied yet. */
		const copying = [];
		const d = {
			lost: new Promise((r) => (lose = r)),
			lose: () => lose({ reason: 'unknown' }),
			addEventListener: nothing,
			queue: {
				submit: () => seen.submits++,
				writeBuffer: (buffer, at, data) => {
					if (buffer.destroyed || at + data.byteLength > buffer.size) throw new Error('written past the end of a buffer, or to one destroyed');
					seen.writes.push({ buffer, bytes: new Uint8Array(data.buffer ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data.slice(0)) });
				},
				copyExternalImageToTexture: ({ source }) => { seen.copied.push(source); copying.push(source); },
				// a picture may be read as late as this
				onSubmittedWorkDone: async () => { if (copying.splice(0).some((source) => source.closed)) throw new Error('a picture was let go of before it was copied'); },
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
				return { code, format: o.fragment.targets[0].format, samples: o.multisample?.count ?? 1, depth: o.depthStencil?.format, buffers: o.vertex.buffers ?? [] };
			},
			createBuffer: ({ size }) => made({ size }),
			createTexture: ({ size, format, mipLevelCount = 1, sampleCount = 1 }) => { const t = made({ width: size[0], height: size[1], format, mipLevelCount, sampleCount }); t.createView = () => ({ texture: t }); return t; },
			createBindGroup: ({ layout, entries }) => {
				if (entries.length !== layout.entries.length) throw new Error('a binding is missing');
				for (const { binding, resource } of entries) if (!resource) throw new Error(`binding ${binding} is not set`);
				return { entries };
			},
			createCommandEncoder: () => ({
				finish: nothing,
				beginRenderPass: ({ colorAttachments, depthStencilAttachment }) => {
					let pipeline, group;
					/** The buffers its vertices are read from. */
					const from = [];
					const { view, resolveTarget } = colorAttachments[0];
					const samples = view.texture?.sampleCount ?? 1;
					const deep = depthStencilAttachment?.view.texture;
					if (deep && deep.sampleCount !== samples) throw new Error('the depth buffer has not the samples of its target');
					return {
						setPipeline: (p) => (pipeline = p),
						setBindGroup: (_n, g) => (group = g),
						setVertexBuffer: (i, buffer) => (from[i] = buffer),
						end: nothing,
						draw: (vertices, instances = 1, _start = 0, first = 0) => {
							for (const { resource } of group.entries) if (resource.texture?.destroyed || resource.buffer?.destroyed) throw new Error('drawn with something destroyed');
							if (pipeline.samples !== samples || pipeline.depth !== deep?.format) throw new Error(`a pass for ${pipeline.samples} samples and ${pipeline.depth ?? 'no'} depth, drawn into ${samples} and ${deep?.format ?? 'no'}`);
							pipeline.buffers.forEach(({ arrayStride, stepMode }, i) => {
								if (!from[i] || from[i].destroyed) throw new Error(`vertex buffer ${i} is not set, or destroyed`);
								if (from[i].size < arrayStride * (stepMode === 'instance' ? first + instances : vertices)) throw new Error(`drawn past the end of vertex buffer ${i}`);
							});
							seen.draws.push({ code: pipeline.code, group, vertices, instances, first, target: resolveTarget ?? view });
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
	define('Image', class { width = 1000; height = 800; naturalWidth = 1000; naturalHeight = 800; async decode() { if (/missing/.test(this.src)) throw new Error('no'); } });
	define('createImageBitmap', async ({ width, height }) => { const bitmap = { width, height, closed: false, close() { bitmap.closed = true; } }; return bitmap; });
	/** What the page listens to, by event. */
	const heard = new Map();
	seen.fire = (type, event) => { for (const told of [...(heard.get(type) ?? [])]) told(event); };
	define('document', { hidden: false, documentElement: { addEventListener: nothing }, addEventListener: (type, told) => heard.set(type, (heard.get(type) ?? new Set()).add(told)), removeEventListener: (type, told) => heard.get(type)?.delete(told), createElement: () => ({ width: 0, height: 0, style: {}, getContext: paper, append: nothing, remove: nothing }), body: {} });
	define('getComputedStyle', () => ({ fontFamily: 'sans-serif', getPropertyValue: () => '' }));
	define('requestAnimationFrame', nothing);
	console.warn = (...args) => seen.warnings.push(args.map(String).join(' '));
	return seen;
}

/** Classes put on and taken off, that nothing asks for. */
const classes = () => ({ add: nothing, remove: nothing, toggle: nothing });

/** An element with a canvas in it, as a card is, and two pictures for a slideshow. */
export function fakeElement(width = 240, height = 300) {
	const slides = ['one', 'two'].map((alt) => ({ src: `/${alt}.webp`, alt, hidden: false, classList: classes(), decode: async () => {} }));
	const context = { configured: 0, configure() { this.configured++; }, unconfigure() { this.configured = 0; }, getCurrentTexture: () => ({ createView: () => ({ canvas: true }) }) };
	const el = {
		clientWidth: width, clientHeight: height, dataset: {}, context,
		canvas: { width: 0, height: 0, style: { removeProperty: nothing }, getContext: (kind) => (kind === 'webgpu' ? context : null), remove() { el.canvas = null; } },
		querySelector: () => el.canvas,
		querySelectorAll: (/** @type {string} */ what) => (what === 'img[data-slide]' ? slides : []),
		addEventListener: nothing,
		removeEventListener: nothing,
		contains: () => false,
		append: nothing,
		classList: classes(),
		style: { setProperty: nothing },
		getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
	};
	return el;
}

/** Long enough for whatever has been started to finish starting. */
export const settle = () => new Promise((r) => setTimeout(r, 20));
