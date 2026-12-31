import type { CascadeGridConfig } from './cascade-grid.js';

export type { CascadeGridConfig } from './cascade-grid.js';
export { cascadeStill } from './cascade-grid.js';

/** Starts the grid on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the still stays. Returns a function that stops it. */
export declare function cascadeGrid(el: HTMLElement, config: CascadeGridConfig): () => void;
