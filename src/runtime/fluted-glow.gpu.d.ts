import type { FlutedGlowConfig } from './fluted-glow.js';

export type { FlutedGlowConfig, GlowShape } from './fluted-glow.js';
export { glowStill } from './fluted-glow.js';

/** Starts the light on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the still stays. Returns a function that stops it. */
export declare function flutedGlow(el: HTMLElement, config: FlutedGlowConfig): () => void;
