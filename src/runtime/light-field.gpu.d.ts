import type { LightFieldConfig } from './light-field.js';

export type { LightFieldConfig } from './light-field.js';

/** Starts a light field in `el`'s canvas, drawn with WebGPU; without it the canvas is removed and what is under it stays. Returns a function that stops it. */
export declare function lightField(el: HTMLElement, config: LightFieldConfig): () => void;
