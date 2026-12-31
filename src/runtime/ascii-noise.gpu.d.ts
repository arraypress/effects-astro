import type { AsciiNoiseConfig } from './ascii-noise.js';

export type { AsciiNoiseConfig } from './ascii-noise.js';

/** Starts the noise on an element (its first canvas), drawn with WebGPU, the `font` loaded first; without it the canvas is removed. Returns a function that stops it. */
export declare function asciiNoise(el: HTMLElement, config: AsciiNoiseConfig): () => void;
