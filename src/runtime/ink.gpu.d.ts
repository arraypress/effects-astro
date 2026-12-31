import type { InkConfig } from './ink.js';

export type { InkConfig } from './ink.js';

/** Starts ink in `el`'s canvas (transparent where there is none), drawn with WebGPU; without it the canvas is removed. Returns a function that stops it. */
export declare function ink(el: HTMLElement, config: InkConfig): () => void;
