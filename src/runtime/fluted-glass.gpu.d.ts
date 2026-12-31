import type { FlutedGlassConfig } from './fluted-glass.js';

export type { FlutedGlassConfig } from './fluted-glass.js';

/** Starts fluted glass on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the element's background shows. Returns a function that stops it. */
export declare function flutedGlass(el: HTMLElement, config: FlutedGlassConfig): () => void;
