import type { CausticsConfig } from './caustics.js';

export type { CausticsConfig, CausticTones } from './caustics.js';
export { causticTones } from './caustics.js';

/** Starts the caustics on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the element's background shows. Returns a function that stops them. */
export declare function caustics(el: HTMLElement, config: CausticsConfig): () => void;
