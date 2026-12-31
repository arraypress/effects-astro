import type { NeonSwarmConfig } from './neon-swarm.js';

export type { NeonSwarmConfig } from './neon-swarm.js';

/** Starts a neon swarm in `el`'s canvas, drawn with WebGPU; without it the canvas is removed. Returns a function that stops it. */
export declare function neonSwarm(el: HTMLElement, config: NeonSwarmConfig): () => void;
