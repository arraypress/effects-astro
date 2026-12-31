import type { Gpu, SamplerKind } from './gpu.js';
import type { UniformValue } from './uniforms.js';

export interface PassOptions {
	/** The WGSL: a fragment entry `fs`, and a vertex entry `vs` when it draws geometry (without one, the triangle that covers the target). */
	code: string;
	/** The settings it reads as `u.name`, with their WGSL types. */
	uniforms?: Record<string, string>;
	/** The pictures it reads as `name`, each with a `nameSampler` of the kind given. */
	textures?: Record<string, SamplerKind>;
	/** What `vs` reads from the buffers it is drawn with. */
	buffers?: GPUVertexBufferLayout[];
	/** The target's format. Default the canvas's. */
	format?: GPUTextureFormat;
	/** How it lands on what is there: added, laid over (premultiplied), or the brighter of the two in each channel. Default it replaces it. */
	blend?: 'add' | 'over' | 'max';
	/** The target's samples a pixel (4 for a multisampled one). Default 1. */
	samples?: number;
	/**
	 * What it does with the target's depth buffer: hidden by what is nearer and hiding what is behind (`write`), hidden but hiding nothing
	 * (`test`), or neither (`ignore`). Every pass drawn into a target that has one says, and no other does. Clip space runs from 0, nearest, to 1.
	 */
	depth?: 'write' | 'test' | 'ignore';
	/** Faces left out: `back`, those turned away (a face's corners run anticlockwise seen from its front). Default `none`. */
	cull?: GPUCullMode;
	/** What its vertices make. Default `triangle-list`. */
	topology?: GPUPrimitiveTopology;
}

export interface Pass {
	/** Changes some settings; they keep until changed again. Throws for a name or a length that isn't the pass's. */
	set(values: Record<string, UniformValue>): void;
	/** Changes some pictures. */
	bind(textures: Record<string, GPUTextureView>): void;
	/** Draws it into an open render pass (`onto`), with the settings and pictures as they are now; `first` is the instance it starts from. */
	draw(render: GPURenderPassEncoder, what?: { vertices?: number; instances?: number; first?: number; buffers?: GPUBuffer[] }): void;
	/** What nothing has set or bound yet. */
	unset(): string[];
	/** Frees its buffers. */
	destroy(): void;
}

/** What every depth buffer is kept in. */
export declare const DEPTH: GPUTextureFormat;
/** The WGSL a pass is compiled from: what it takes, declared, then its code. */
export declare function passCode(options: Pick<PassOptions, 'code' | 'uniforms' | 'textures'>): string;
/** Opens a render pass onto a texture: draw into it, then `end()`. `clear` null keeps what is there; `resolve` is where a multisampled target's smoothed picture goes; `depth` is a depth buffer (in `DEPTH`), which starts empty and is not kept. */
export declare function onto(encoder: GPUCommandEncoder, view: GPUTextureView, options?: { clear?: GPUColor | null; resolve?: GPUTextureView; depth?: GPUTextureView }): GPURenderPassEncoder;
/** Makes a pass, compiling its shader once a page for its source. Rejects when it does not compile. */
export declare function createPass(gpu: Gpu, options: PassOptions): Promise<Pass>;
