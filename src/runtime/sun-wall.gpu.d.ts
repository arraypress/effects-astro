import type { SunWallConfig } from './sun-wall.js';

export type { SunWallConfig, SunWallMode } from './sun-wall.js';
export { sunWallStill } from './sun-wall.js';

/** Starts the light on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the still stays. Returns a function that stops it. */
export declare function sunWall(el: HTMLElement, config: SunWallConfig): () => void;
