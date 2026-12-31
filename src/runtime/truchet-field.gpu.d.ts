import type { TruchetFieldConfig } from './truchet-field.js';

export type { TruchetFieldConfig } from './truchet-field.js';
export { truchetStill } from './truchet-field.js';

/** Starts the field on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the still stays. Returns a function that stops it. */
export declare function truchetField(el: HTMLElement, config: TruchetFieldConfig): () => void;
