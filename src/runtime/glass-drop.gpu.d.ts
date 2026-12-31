import type { GlassDropConfig } from './glass-drop.js';

export type { GlassDropConfig } from './glass-drop.js';

/** Starts the glass drop on an element (its first canvas); without WebGPU the canvas is removed and the element's background stays. Returns a function that stops it. */
export declare function glassDrop(el: HTMLElement, config: GlassDropConfig): () => void;
