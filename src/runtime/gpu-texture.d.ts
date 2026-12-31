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
