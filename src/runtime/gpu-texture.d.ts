import type { Gpu } from './gpu.js';

/** A picture on the GPU. */
export interface Picture {
	/** What a pass binds. */
	view: GPUTextureView;
	width: number;
	height: number;
	destroy(): void;
}

/** Puts a loaded picture on the GPU; `mipmap` for one drawn much smaller than it is, or read with a bias. */
export declare function gpuImage(
	gpu: Gpu,
	source: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement | ImageBitmap | OffscreenCanvas,
	options?: { mipmap?: boolean },
): Promise<Picture>;

/** A picture made of bytes, one empty pixel to begin with. */
export interface Bytes {
	/** What a pass binds now: bind it again after a `write` that changed the size. */
	view: GPUTextureView;
	/** Replaces what it holds, rows from the top; true when the size changed, so `view` is a new one. */
	write(data: Uint8Array | Uint8ClampedArray, width: number, height: number): boolean;
	destroy(): void;
}

/** A distance field, a mask or a table on the GPU: 1 byte a pixel (read as `.r`) or 4 (the default). */
export declare function gpuBytes(gpu: Gpu, options?: { channels?: 1 | 4 }): Bytes;
