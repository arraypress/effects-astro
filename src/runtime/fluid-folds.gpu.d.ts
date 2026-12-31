import type { FluidFoldsConfig } from './fluid-folds.js';

export type { FluidFoldsConfig, FoldStyle } from './fluid-folds.js';
export { foldsStill } from './fluid-folds.js';

/** Starts the folds on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the still stays. Returns a function that stops it. */
export declare function fluidFolds(el: HTMLElement, config: FluidFoldsConfig): () => void;
