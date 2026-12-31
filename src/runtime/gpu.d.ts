/** The page's one WebGPU device, with what is kept for it. */
export interface Gpu {
	device: GPUDevice;
	/** The format canvases take here. */
	format: GPUTextureFormat;
	/** Whether the device is gone: nothing drawn with it shows any more. */
	lost: boolean;
	/** Counts what `run` has sent, so a pass drawn twice in one frame knows. */
	frame: number;
	/** Calls `told` once if the device is lost; returns how to stop listening. */
	onLost(told: () => void): () => void;
	/** Records some work and sends it to the GPU. */
	run(work: (encoder: GPUCommandEncoder) => void): void;
	/** What was made for a key, made on first use. */
	keep<T>(kind: string, key: string, make: () => T): T;
}

/** Whether the browser has WebGPU at all (it may still have no adapter to give). */
export declare const hasGpu: () => boolean;
/** The page's device, asked for on the first call; null without WebGPU, without an adapter, or once it has been lost too often. */
export declare function getGpu(): Promise<Gpu | null>;

/** A shader module, compiled once for its source. */
export declare const shaderModule: (gpu: Gpu, code: string) => GPUShaderModule;

/** `linear`: smooth, between mipmaps too, stopping at the edges; `repeat`: the same, tiling; `nearest`: square pixels. */
export type SamplerKind = 'linear' | 'repeat' | 'nearest';
export declare function sampler(gpu: Gpu, kind: SamplerKind): GPUSampler;

/** A vertex buffer for geometry that changes size from frame to frame. */
export interface RoomyBuffer {
	/** The buffer now (a new one once it has grown). */
	buffer(): GPUBuffer;
	/** Puts the data in it, from its start. */
	write(data: Float32Array): void;
	destroy(): void;
}
export declare function vertexBuffer(gpu: Gpu, bytes?: number): RoomyBuffer;
