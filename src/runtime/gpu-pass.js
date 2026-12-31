/**
 * @module @arraypress/effects-astro/gpu-pass
 *
 * One drawing step on the GPU: a shader, its settings and its pictures. A
 * pass says what it takes (`uniforms` by name and type, `textures` by name)
 * and the WGSL that declares them is written for it, so a shader reads
 * `u.time`, and `textureSample(photo, photoSampler, uv)`, with no binding
 * numbers to keep in step. Its code has a fragment entry called `fs`, and a
 * vertex entry called `vs` when it draws geometry; without one it is drawn
 * on the triangle that covers the target.
 *
 * Settings are plain values, kept until they are changed. A pass may be drawn
 * several times in a frame with different settings (a blur across, then
 * down). That needs care here: everything written to a buffer in a frame is
 * written before any of the frame's drawing, so two draws reading one buffer
 * would both see the last values. Each draw of a frame has a buffer of its own.
 */

import { shaderModule, sampler } from './gpu.js';
import { uniformLayout, uniformStruct, uniformBlock } from './uniforms.js';

/** The triangle that covers the target: (-1, -1), (3, -1) and (-1, 3). */
const COVER = `
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
	return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}
`;

/** How drawing lands on what is there: added to it (light, fields), laid over it (premultiplied alpha), or the brighter of the two in each channel. */
const BLENDS = {
	add: { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } },
	over: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } },
	max: { color: { operation: 'max', srcFactor: 'one', dstFactor: 'one' }, alpha: { operation: 'max', srcFactor: 'one', dstFactor: 'one' } },
};

/** What every depth buffer is kept in. */
export const DEPTH = 'depth24plus';

/** What a pass does with its target's depth buffer: hidden by what is nearer and hiding what is behind, hidden but hiding nothing, or neither. */
const DEPTHS = {
	write: { depthWriteEnabled: true, depthCompare: 'less-equal' },
	test: { depthWriteEnabled: false, depthCompare: 'less-equal' },
	ignore: { depthWriteEnabled: false, depthCompare: 'always' },
};

/** The most bind groups a draw keeps (a pair of textures taking turns needs two): past that, textures were remade. */
const GROUPS = 8;

/** A number for each texture view, so a set of them has a key. */
/** @type {WeakMap<GPUTextureView, number>} */
const views = new WeakMap();
let viewCount = 0;

/**
 * A texture view's number.
 *
 * @param {GPUTextureView} view The view.
 * @returns {number} Its number.
 */
function numberOf(view) {
	if (!views.has(view)) views.set(view, ++viewCount);
	return /** @type {number} */ (views.get(view));
}

/**
 * @typedef {import('./gpu.js').Gpu} Gpu
 * @typedef {import('./gpu.js').SamplerKind} SamplerKind
 *
 * @typedef {object} PassOptions
 * @property {string} code The WGSL: `fs`, and `vs` for geometry.
 * @property {Record<string, string>} [uniforms] The settings it reads as `u.name`, with their WGSL types.
 * @property {Record<string, SamplerKind>} [textures] The pictures it reads as `name`, each with a `nameSampler` of the kind given.
 * @property {GPUVertexBufferLayout[]} [buffers] What `vs` reads from the buffers it is drawn with.
 * @property {GPUTextureFormat} [format] The target's format; default the canvas's.
 * @property {'add' | 'over' | 'max'} [blend] How it lands on what is there; default it replaces it.
 * @property {number} [samples=1] The target's samples a pixel (4 for a multisampled one).
 * @property {'write' | 'test' | 'ignore'} [depth] What it does with the target's depth buffer (`DEPTHS`): every pass drawn into a target
 *   that has one says, and no other does. Clip space runs from 0, nearest, to 1.
 * @property {GPUCullMode} [cull='none'] Faces left out: `back`, those turned away (a face's corners run anticlockwise seen from its front).
 * @property {GPUPrimitiveTopology} [topology='triangle-list'] What its vertices make.
 *
 * @typedef {object} Pass
 * @property {(values: Record<string, import('./uniforms.js').UniformValue>) => void} set Changes some settings.
 * @property {(textures: Record<string, GPUTextureView>) => void} bind Changes some pictures.
 * @property {(render: GPURenderPassEncoder, what?: { vertices?: number, instances?: number, first?: number, buffers?: GPUBuffer[] }) => void} draw
 *   Draws it into an open render pass (`onto`), with the settings and pictures as they are now; `first` is the instance it starts from.
 * @property {() => string[]} unset What nothing has set or bound yet.
 * @property {() => void} destroy Frees its buffers.
 */

/**
 * The WGSL a pass is compiled from: what it takes, declared, then its code.
 *
 * @param {Pick<PassOptions, 'code' | 'uniforms' | 'textures'>} options The pass.
 * @returns {string} The whole shader.
 */
export function passCode({ code, uniforms, textures }) {
	let head = '';
	let at = 0;
	if (uniforms) head += `${uniformStruct('Uniforms', uniforms)}@group(0) @binding(${at++}) var<uniform> u: Uniforms;\n`;
	for (const name of Object.keys(textures ?? {})) {
		head += `@group(0) @binding(${at++}) var ${name}: texture_2d<f32>;\n@group(0) @binding(${at++}) var ${name}Sampler: sampler;\n`;
	}
	// directives (`diagnostic`, `enable`) must come before anything else in a shader: they go on top, with any comment over them
	const [, directives, rest] = /** @type {RegExpExecArray} */ (/^((?:\s+|\/\/[^\n]*\n|(?:diagnostic|enable|requires)\b[^;]*;)*)([\s\S]*)$/.exec(code));
	return `${directives}\n${head}${/@vertex\b/.test(code) ? '' : COVER}${rest}`;
}

/**
 * Opens a render pass onto a texture.
 *
 * @param {GPUCommandEncoder} encoder The frame's encoder.
 * @param {GPUTextureView} view What to draw into.
 * @param {{ clear?: GPUColor | null, resolve?: GPUTextureView, depth?: GPUTextureView }} [options] The colour it starts as (default
 *   transparent; null keeps what is there); for a multisampled target, where its smoothed picture goes; and a depth buffer (in `DEPTH`,
 *   with the target's samples), which starts empty and is not kept.
 * @returns {GPURenderPassEncoder} The render pass: draw into it, then `end()`.
 */
export function onto(encoder, view, { clear = [0, 0, 0, 0], resolve, depth } = {}) {
	return encoder.beginRenderPass({
		colorAttachments: [{ view, resolveTarget: resolve, loadOp: clear ? 'clear' : 'load', clearValue: clear ?? undefined, storeOp: resolve ? 'discard' : 'store' }],
		depthStencilAttachment: depth && { view: depth, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard' },
	});
}

/**
 * Makes a pass, compiling its shader (once a page: the same source is never compiled twice).
 *
 * @param {Gpu} gpu The device.
 * @param {PassOptions} options The pass.
 * @returns {Promise<Pass>} It, compiled.
 * @throws {Error} When the shader does not compile.
 */
export async function createPass(gpu, options) {
	const { device } = gpu;
	const { uniforms, textures = {}, buffers = [], format = gpu.format, blend, samples = 1, depth, cull, topology } = options;
	const names = Object.keys(textures);
	const code = passCode(options);
	const layoutKey = `${uniforms ? 'u' : ''}${names.length}`;
	/** @type {GPUBindGroupLayout} */
	const layout = gpu.keep('layout', layoutKey, () => {
		// written out, not 'auto': an automatic layout leaves out what a shader happens not to read, and binding it then fails
		const visibility = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
		/** @type {GPUBindGroupLayoutEntry[]} */
		const entries = uniforms ? [{ binding: 0, visibility, buffer: {} }] : [];
		for (let i = 0; i < names.length; i++) entries.push({ binding: entries.length, visibility, texture: {} }, { binding: entries.length + 1, visibility, sampler: {} });
		return device.createBindGroupLayout({ entries });
	});
	/** @type {GPURenderPipeline} */
	const pipeline = await gpu.keep('pipeline', JSON.stringify([format, blend, samples, buffers, depth, cull, topology, code]), () => {
		const module = shaderModule(gpu, code);
		return device.createRenderPipelineAsync({
			layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
			vertex: { module, entryPoint: 'vs', buffers },
			fragment: { module, entryPoint: 'fs', targets: [{ format, blend: blend && /** @type {GPUBlendState} */ (BLENDS[blend]) }] },
			multisample: { count: samples },
			primitive: { topology, cullMode: cull },
			depthStencil: depth && { format: DEPTH, .../** @type {{ depthWriteEnabled: boolean, depthCompare: GPUCompareFunction }} */ (DEPTHS[depth]) },
		});
	});

	const block = uniforms ? uniformBlock(uniformLayout(uniforms)) : null;
	const words = block && new Uint32Array(block.bytes);
	/** @type {Record<string, GPUTextureView>} */
	const bound = {};
	/** One for each time it is drawn in a frame: its own buffer, what is in it, and its bind groups by the pictures in them. */
	/** @type {{ buffer: GPUBuffer | null, held: Uint32Array | null, groups: Map<string, GPUBindGroup> }[]} */
	const draws = [];
	let frame = -1;
	let turn = 0;

	/**
	 * This draw's place among the frame's, its buffer holding the settings as they are now.
	 *
	 * @returns {typeof draws[number]} The place.
	 */
	const place = () => {
		if (frame !== gpu.frame) {
			frame = gpu.frame;
			turn = 0;
		}
		let at = draws[turn++];
		if (!at) {
			at = { buffer: block && device.createBuffer({ size: block.bytes.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }), held: null, groups: new Map() };
			draws.push(at);
			// a setting left at 0 by mistake draws something, only not the right thing: say so, the first time
			const forgotten = block?.unset() ?? [];
			if (draws.length === 1 && forgotten.length) console.warn('[effects-astro] drawn with nothing set for', forgotten.join(', '));
		}
		// most settings never change: write only when some have
		if (block && words && (!at.held || words.some((word, i) => word !== /** @type {Uint32Array} */ (at.held)[i]))) {
			device.queue.writeBuffer(/** @type {GPUBuffer} */ (at.buffer), 0, block.bytes);
			at.held = words.slice();
		}
		return at;
	};

	/**
	 * The bind group for a draw: its buffer and the pictures bound now.
	 *
	 * @param {typeof draws[number]} at The draw's place.
	 * @returns {GPUBindGroup} The group.
	 */
	const groupOf = (at) => {
		const key = names.map((name) => numberOf(bound[name])).join();
		let group = at.groups.get(key);
		if (group) return group;
		if (at.groups.size >= GROUPS) at.groups.clear();
		/** @type {GPUBindingResource[]} */
		const resources = at.buffer ? [{ buffer: at.buffer }] : [];
		for (const name of names) resources.push(bound[name], sampler(gpu, textures[name]));
		group = device.createBindGroup({ layout, entries: resources.map((resource, binding) => ({ binding, resource })) });
		at.groups.set(key, group);
		return group;
	};

	return {
		set: (values) => block?.set(values),
		bind(next) {
			for (const [name, view] of Object.entries(next)) {
				if (!(name in textures)) throw new TypeError(`No texture named ${name}`);
				bound[name] = view;
			}
		},
		draw(render, { vertices = 3, instances = 1, first = 0, buffers: from = [] } = {}) {
			const missing = names.find((name) => !bound[name]);
			if (missing) throw new Error(`Nothing is bound to ${missing}`);
			render.setPipeline(pipeline);
			render.setBindGroup(0, groupOf(place()));
			from.forEach((buffer, i) => render.setVertexBuffer(i, buffer));
			render.draw(vertices, instances, 0, first);
		},
		unset: () => [...(block?.unset() ?? []), ...names.filter((name) => !bound[name])],
		destroy() {
			for (const { buffer } of draws) buffer?.destroy();
			draws.length = 0;
		},
	};
}
