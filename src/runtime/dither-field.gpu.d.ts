import type { DitherFieldConfig } from './dither-field.js';

export type { DitherFieldConfig } from './dither-field.js';
export { ditherStill } from './dither-field.js';

/** Starts the field on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the still stays. Returns a function that stops it. */
export declare function ditherField(el: HTMLElement, config: DitherFieldConfig): () => void;
