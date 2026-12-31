import type { RainOnGlassConfig } from './rain-on-glass.js';

export type { RainOnGlassConfig } from './rain-on-glass.js';

/** Starts rain on glass on an element (its first canvas); without WebGPU, or when the photo can't be loaded, the canvas is removed and the photo stays. Returns a function that stops it. */
export declare function rainOnGlass(el: HTMLElement, config: RainOnGlassConfig): () => void;
