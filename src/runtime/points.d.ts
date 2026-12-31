import type { Gpu } from './gpu.js';
import type { UniformValue } from './uniforms.js';

/** WGSL_PROJECT in JavaScript: where a scene point lands, 0–1 from the top left, after turning `turnY` then `turnX`. */
export function projectPoint(v: [number, number, number], turnY: number, turnX: number, aspect: number): { x: number; y: number };

/** WGSL: `rotateX(v, a)`, `rotateY(v, a)` and `project(v, aspect) -> vec4f` for a small 3D scene (`projectPoint`, ./points.js, in JavaScript). */
export const WGSL_PROJECT: string;

export interface PointsOptions {
	/** WGSL with `fn particle(p: vec4f) -> Particle`: what each particle's four numbers mean, as `Particle(pos, size, colour, alpha)` (clip space, px across, 0–1 a channel, a strength). */
	code: string;
	/** What it reads as `u.name`, with their WGSL types. `u.res`, the target's size in pixels, is always there and has to be set; `shift` and `channel` are taken. */
	uniforms?: Record<string, string>;
	/** A fragment entry `fs(sprite: Sprite)` in place of the soft round dot, reading `at` (0–1 across and down the square), `colour`, `alpha` and `size`. */
	sprite?: string;
	/** Whether dots that overlap add up, or the brighter shows. Default `add`. */
	blend?: 'add' | 'max';
	/** The target's format. Default the canvas's. */
	format?: GPUTextureFormat;
}

/** A point renderer: soft round dots, each a square facing the viewer. */
export interface Points {
	/** Sets some of the uniforms; they keep until changed. */
	set(values: Record<string, UniformValue>): void;
	/** Replaces the particles, four numbers each. It may be called every frame, before `draw`. */
	upload(data: Float32Array): void;
	/** How many particles there are. */
	count(): number;
	/** Draws them into an open render pass: once, or with `aberration` over 0 three times, red, green and blue that many pixels apart. */
	draw(render: GPURenderPassEncoder, aberration?: number): void;
	/** Frees its buffers. */
	destroy(): void;
}

/** Makes a point renderer, with no particles yet. Rejects when its shader does not compile. */
export function createPoints(gpu: Gpu, options: PointsOptions): Promise<Points>;
