import type { LightProjectionConfig } from './light-projection.js';

export type { LightProjectionConfig } from './light-projection.js';
export { projectionStill } from './light-projection.js';

/** Starts the projection on an element (its first canvas); without WebGPU the canvas is removed and the still stays. Returns a function that stops it. */
export declare function lightProjection(el: HTMLElement, config: LightProjectionConfig): () => void;
