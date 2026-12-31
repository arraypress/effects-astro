import type { PhotoGlitchConfig } from './photo-glitch.js';

export type { PhotoGlitchConfig, GlitchArea } from './photo-glitch.js';
export { photoGlitchStill } from './photo-glitch.js';

/** Starts the signal on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the still stays. Returns a function that stops it. */
export declare function photoGlitch(el: HTMLElement, config: PhotoGlitchConfig): () => void;
