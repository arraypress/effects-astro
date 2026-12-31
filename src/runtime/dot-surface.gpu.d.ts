import type { DotSurfaceConfig } from './dot-surface.js';

export type { DotSurfaceConfig } from './dot-surface.js';
export { MAX_COLORS, sheetDepth, sheetAt, sheetGrid, gradientUniform } from './dot-surface.js';

/** Starts the dot surface in `el`'s canvas, drawn with WebGPU; without it the canvas is removed. Returns a function that stops it. */
export declare function dotSurface(el: HTMLElement, config: DotSurfaceConfig): () => void;
