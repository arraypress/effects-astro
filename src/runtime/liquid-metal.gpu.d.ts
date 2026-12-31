import type { LiquidMetalConfig } from './liquid-metal.js';

export type { LiquidMetalConfig, MetalName } from './liquid-metal.js';
export { logoBox } from './liquid-metal.js';

/** Starts liquid metal in `el`'s canvas, drawn with WebGPU; without it the canvas is removed. Returns a function that stops it. */
export declare function liquidMetal(el: HTMLElement, config: LiquidMetalConfig): () => void;
