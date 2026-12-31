import type { VoxelLogoConfig } from './voxel-logo.js';

export type { VoxelLogoConfig } from './voxel-logo.js';

/** Starts a voxel logo in `el`'s canvas, drawn with WebGPU; without it, or a shape to build, the canvas is removed. Returns a function that stops it. */
export declare function voxelLogo(el: HTMLElement, config: VoxelLogoConfig): () => void;
