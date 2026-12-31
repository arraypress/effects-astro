import type { ImageRippleConfig } from './image-ripple.js';

export type { ImageRippleConfig } from './image-ripple.js';
export { fitScale, waterMotion } from './image-ripple.js';

/** Starts the ripples in `el`'s canvas, drawn with WebGPU, over the photo under it; without it the canvas is removed. Returns a function that stops it. */
export declare function imageRipple(el: HTMLElement, config: ImageRippleConfig): () => void;
