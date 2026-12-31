import type { LensFlareConfig } from './lens-flare.js';

export type { LensFlareConfig } from './lens-flare.js';
export { flareStill } from './lens-flare.js';

/** Starts the flare on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the still stays. Returns a function that stops it. */
export declare function lensFlare(el: HTMLElement, config: LensFlareConfig): () => void;
