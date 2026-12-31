import type { KineticGridConfig } from './kinetic-grid.js';

export type { KineticGridConfig } from './kinetic-grid.js';
export { gridStill } from './kinetic-grid.js';

/** Starts the grid on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the still stays. Returns a function that stops it. */
export declare function kineticGrid(el: HTMLElement, config: KineticGridConfig): () => void;
