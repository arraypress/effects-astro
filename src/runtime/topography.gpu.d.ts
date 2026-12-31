import type { TopographyConfig } from './topography.js';

export type { TopographyConfig } from './topography.js';

/** Starts the topography on an element (its first canvas); without WebGPU the canvas is removed and the element's background stays. Returns a function that stops it. */
export declare function topography(el: HTMLElement, config: TopographyConfig): () => void;
