import type { GlassPlatesConfig } from './glass-plates.js';

export type { GlassPlatesConfig } from './glass-plates.js';
export { plateOffset, plateTints } from './glass-plates.js';

/** Starts the glass plates on an element (its first canvas); without WebGPU the canvas is removed and the element's background stays. Returns a function that stops it. */
export declare function glassPlates(el: HTMLElement, config: GlassPlatesConfig): () => void;
