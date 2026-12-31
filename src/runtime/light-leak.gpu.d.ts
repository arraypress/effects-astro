import type { LightLeakConfig } from './light-leak.js';

export type { LightLeakConfig } from './light-leak.js';
export { lightLeakStill } from './light-leak.js';

/** Starts the light leak on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the still stays. Returns a function that stops it. */
export declare function lightLeak(el: HTMLElement, config: LightLeakConfig): () => void;
