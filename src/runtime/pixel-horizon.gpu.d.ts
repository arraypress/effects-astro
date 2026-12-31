import type { PixelHorizonConfig } from './pixel-horizon.js';

export type { PixelHorizonConfig, HorizonSide } from './pixel-horizon.js';
export { horizonStill } from './pixel-horizon.js';

/** Starts the horizon on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the still stays. Returns a function that stops it. */
export declare function pixelHorizon(el: HTMLElement, config: PixelHorizonConfig): () => void;
