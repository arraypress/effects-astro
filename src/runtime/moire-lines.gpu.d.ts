import type { MoireLinesConfig } from './moire-lines.js';

export type { MoireLinesConfig, MoireFan } from './moire-lines.js';
export { moireStill } from './moire-lines.js';

/** Starts the fans on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the still stays. Returns a function that stops it. */
export declare function moireLines(el: HTMLElement, config: MoireLinesConfig): () => void;
