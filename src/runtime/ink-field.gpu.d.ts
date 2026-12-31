import type { InkFieldConfig } from './ink-field.js';

export type { InkFieldConfig } from './ink-field.js';
export { inkFieldSettings, inkFallback } from './ink-field.js';

/** Starts an ink field in `el`'s canvas, drawn with WebGPU; without it the canvas is removed and the colours stand in, as still pools of light. Returns a function that stops it. */
export declare function inkField(el: HTMLElement, config: InkFieldConfig): () => void;
