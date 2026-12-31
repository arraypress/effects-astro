import type { GlassGlyphConfig } from './glass-glyph.js';

export type { GlassGlyphConfig } from './glass-glyph.js';

/** Starts glass on an element (its first canvas); without WebGPU the canvas is removed and the element's background stays. Returns a function that stops it. */
export declare function glassGlyph(el: HTMLElement, config: GlassGlyphConfig): () => void;
