import type { WaterSurfaceConfig } from './water-surface.js';

export type { WaterSurfaceConfig, WaterLook, WaterLookName } from './water-surface.js';
export { waterStill, waterStillSvg } from './water-surface.js';

/** Starts the water on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the still stays. Returns a function that stops it. */
export declare function waterSurface(el: HTMLElement, config?: WaterSurfaceConfig): () => void;
