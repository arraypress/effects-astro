import type { DitherGradientConfig } from './dither-gradient.js';

export type { DitherGradientConfig, GradientShape } from './dither-gradient.js';
export { gradientStill } from './dither-gradient.js';

/** Starts the gradient on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the still stays. Returns a function that stops it. */
export declare function ditherGradient(el: HTMLElement, config: DitherGradientConfig): () => void;
