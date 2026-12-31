import type { HaloRingConfig } from './halo-ring.js';

export type { HaloRingConfig, HaloShape } from './halo-ring.js';

/** Starts a halo ring on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the element's background shows. Returns a function that stops it. */
export declare function haloRing(el: HTMLElement, config: HaloRingConfig): () => void;
