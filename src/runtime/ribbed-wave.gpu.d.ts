import type { RibbedWaveConfig } from './ribbed-wave.js';

export type { RibbedWaveConfig, RibMode, RibProfile } from './ribbed-wave.js';
export { ribbedStill } from './ribbed-wave.js';

/** Starts the ribs on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the still stays. Returns a function that stops it. */
export declare function ribbedWave(el: HTMLElement, config: RibbedWaveConfig): () => void;
