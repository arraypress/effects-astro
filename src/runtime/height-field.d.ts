import type { Gpu, SamplerKind } from './gpu.js';
import type { UniformValue } from './uniforms.js';

/** The most pushes one step takes. */
export const MAX_PUSHES: number;

/** How the surface moves, per step. */
export interface WaveMotion {
	/** Wave speed squared, cells a step (at most 0.5). */
	speed: number;
	/** The pull back to rest. */
	spring: number;
	/** The share of speed kept each step. */
	keep: number;
	/** How much neighbouring speeds even out. */
	viscosity: number;
}

/** How many steps a surface that runs at its own rate (`rate` a second, at most `most` a frame) is due each frame, keeping what is left over for the next. */
export function stepClock(
	rate: number,
	most: number,
): {
	/** The steps for a frame of `time` seconds. */
	due(time: number): number;
	/** Forgets what is left over. */
	reset(): void;
};

/** A wave surface on the GPU, y up: each cell's height and vertical speed. */
export interface HeightField {
	/** Sets some of the step's own uniforms. */
	set(values: Record<string, UniformValue>): void;
	/** Sets some of the step's own textures. */
	bind(textures: Record<string, GPUTextureView>): void;
	/** Sizes the grid: `longSide` cells along the box's longer side, square cells; flat. */
	resize(longSide: number, aspect: number): void;
	/** One step. `pushes` has room for MAX_PUSHES: x, y (box heights), radius and strength for each, of which the first `count` push. */
	step(encoder: GPUCommandEncoder, motion: WaveMotion, pushes: Float32Array, count: number): void;
	/** Flattens the surface. */
	clear(encoder: GPUCommandEncoder): void;
	/** The surface now: `fineAt` reads a height and its speed from it, y up. */
	view(): GPUTextureView;
	/** Frees its textures and buffers. */
	destroy(): void;
}

/** Sets up a height field with a step shader built on WGSL_HEIGHT_FIELD, with what the shader reads of its own. Call its `resize` before stepping it. */
export function createHeightField(gpu: Gpu, step: { code: string; uniforms?: Record<string, string>; textures?: Record<string, SamplerKind> }): Promise<HeightField>;

/**
 * WGSL for a step shader: `waveState(cell)` (height, speed and the Laplacian
 * of each), `waveForce(s)` (wave, spring and viscosity), `wavePushes(uv)`
 * (how far the pushes press a cell down) and `wavePack(h, v)` (the new state,
 * clamped). The grid is a texture called `state`; includes WGSL_FINE. `u.motion`, `u.push`, `u.pushes` and
 * `u.aspect` are declared for it.
 */
export const WGSL_HEIGHT_FIELD: string;
