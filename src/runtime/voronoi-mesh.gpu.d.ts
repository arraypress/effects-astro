import type { VoronoiMeshConfig } from './voronoi-mesh.js';

export type { VoronoiMeshConfig } from './voronoi-mesh.js';
export { meshStill } from './voronoi-mesh.js';

/** Starts the mesh on an element (its first canvas), drawn with WebGPU; without it the canvas is removed and the still stays. Returns a function that stops it. */
export declare function voronoiMesh(el: HTMLElement, config: VoronoiMeshConfig): () => void;
