import type { PhotoBokehConfig } from './photo-bokeh.js';

export type { PhotoBokehConfig, BokehShape } from './photo-bokeh.js';
export { photoBokehStill } from './photo-bokeh.js';

/** Starts the rack focus on an element (its first canvas); without WebGPU the canvas is removed and the still stays. Returns a function that stops it. */
export declare function photoBokeh(el: HTMLElement, config: PhotoBokehConfig): () => void;
