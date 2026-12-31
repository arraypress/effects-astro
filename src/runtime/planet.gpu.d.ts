import type { PlanetConfig } from './planet.js';

export type { PlanetConfig, PlanetKind } from './planet.js';
export { planetPeriod, planetStill } from './planet.js';

/** Starts the planet on an element (its first canvas); without WebGPU the canvas is removed and the still stays. Returns a function that stops it. */
export declare function planet(el: HTMLElement, config: PlanetConfig): () => void;
