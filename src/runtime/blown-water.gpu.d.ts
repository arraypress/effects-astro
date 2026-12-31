import type { BlownWaterConfig } from './blown-water.js';

export type { BlownWaterConfig, WaterEdges } from './blown-water.js';
export { blownStill, blownStillSvg } from './blown-water.js';

/** Starts the water on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the still stays. Returns a function that stops it. */
export declare function blownWater(el: HTMLElement, config: BlownWaterConfig): () => void;
