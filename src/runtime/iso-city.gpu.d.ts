import type { IsoCityConfig } from './iso-city.js';

export type { IsoCityConfig } from './iso-city.js';

/** Starts the city in `el`'s canvas, drawn with WebGPU. Returns a function that stops it. Without WebGPU, `el` gets `is-flat` and the `--iso-*` colours. */
export declare function isoCity(el: HTMLElement, config: IsoCityConfig): () => void;
