import type { MosaicRevealConfig } from './mosaic-reveal.js';

export type { MosaicRevealConfig, MosaicTransition } from './mosaic-reveal.js';
export { glowUniform, tileGrid } from './mosaic-reveal.js';

/** Starts a mosaic slideshow on `el`'s `img[data-slide]` pictures, a canvas over them; without WebGPU the canvas is removed and the images crossfade. Returns a function that stops it. */
export declare function mosaicReveal(el: HTMLElement, config: MosaicRevealConfig): () => void;
