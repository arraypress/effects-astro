import type { Gpu } from './gpu.js';

/** A picture that fades each frame while new things are drawn into it; or, with a fade of 0, two textures to draw through in turn. */
export interface GpuFeedback {
	/** Sizes it for a canvas of that many pixels (at its `scale`), cleared. */
	resize(width: number, height: number): void;
	/** One frame: the last times `fade` (0 clears, 1 keeps all), then `add` draws on top into it. */
	draw(encoder: GPUCommandEncoder, fade: number, add: (render: GPURenderPassEncoder) => void): void;
	/** The latest frame. */
	view(): GPUTextureView;
	/** Its size in pixels. */
	size(): { width: number; height: number };
	destroy(): void;
}

/** Makes a feedback buffer, `scale` of the canvas's size, in half floats (`format`); `floor` is taken off with each fade. Call its `resize` before drawing. */
export declare function createGpuFeedback(gpu: Gpu, options?: { scale?: number; format?: GPUTextureFormat; floor?: number }): Promise<GpuFeedback>;
