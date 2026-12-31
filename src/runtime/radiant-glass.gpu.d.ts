import type { RadiantGlassConfig } from './radiant-glass.js';

export type { RadiantGlassConfig } from './radiant-glass.js';

/** Starts radiant glass on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the element's background shows. Returns a function that stops it. */
export declare function radiantGlass(el: HTMLElement, config: RadiantGlassConfig): () => void;
