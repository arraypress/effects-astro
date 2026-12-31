import type { NebulaLogoConfig } from './nebula-logo.js';

export type { NebulaLogoConfig } from './nebula-logo.js';

/** Starts a nebula logo in `el`'s canvas, drawn with WebGPU; without it the canvas is removed. Returns a function that stops it. */
export declare function nebulaLogo(el: HTMLElement, config: NebulaLogoConfig): () => void;
