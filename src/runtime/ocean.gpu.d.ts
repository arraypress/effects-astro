import type { OceanConfig } from './ocean.js';

export type { OceanConfig } from './ocean.js';

/** Starts the ocean on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the element's background shows. Returns a function that stops it. */
export declare function ocean(el: HTMLElement, config: OceanConfig): () => void;
