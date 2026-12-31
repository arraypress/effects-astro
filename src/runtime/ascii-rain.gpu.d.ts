import type { AsciiRainConfig } from './ascii-rain.js';

export type { AsciiRainConfig } from './ascii-rain.js';

/** Starts ASCII rain on an element (its first canvas), drawn with WebGPU; without it the canvas is removed. Returns a function that stops it. */
export declare function asciiRain(el: HTMLElement, config: AsciiRainConfig): () => void;
