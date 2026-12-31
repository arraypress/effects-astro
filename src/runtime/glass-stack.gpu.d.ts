import type { GlassStackConfig } from './glass-stack.js';

export type { GlassStackConfig } from './glass-stack.js';
export { sliceTints, stackLayout } from './glass-stack.js';

/** Starts the glass stack on an element (its first canvas); without WebGPU the canvas is removed and the element's background stays. Returns a function that stops it. */
export declare function glassStack(el: HTMLElement, config: GlassStackConfig): () => void;
