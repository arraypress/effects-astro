import type { PointCloudConfig } from './point-cloud.js';

export type { PointCloudConfig } from './point-cloud.js';

/** Starts a point cloud in `el`'s canvas, drawn with WebGPU; without it the canvas is removed. Returns a function that stops it. */
export declare function pointCloud(el: HTMLElement, config: PointCloudConfig): () => void;
