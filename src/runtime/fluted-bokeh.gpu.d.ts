import type { FlutedBokehConfig } from './fluted-bokeh.js';

export type { FlutedBokehConfig, BokehGlass } from './fluted-bokeh.js';
export { bokehStill } from './fluted-bokeh.js';

/** Starts the lights and the glass on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the still stays. Returns a function that stops them. */
export declare function flutedBokeh(el: HTMLElement, config: FlutedBokehConfig): () => void;
