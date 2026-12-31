import type { SilkRibbonConfig } from './silk-ribbon.js';

export type { SilkRibbonConfig } from './silk-ribbon.js';

/** Starts a silk ribbon on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the element's background shows. Returns a function that stops it. */
export declare function silkRibbon(el: HTMLElement, config: SilkRibbonConfig): () => void;
