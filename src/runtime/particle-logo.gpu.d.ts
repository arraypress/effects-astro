import type { ParticleLogoConfig } from './particle-logo.js';

export type { ParticleLogoConfig } from './particle-logo.js';

/** Starts a particle logo in `el`'s canvas, drawn with WebGPU; without it the canvas is removed. Returns a function that stops it. */
export declare function particleLogo(el: HTMLElement, config: ParticleLogoConfig): () => void;
