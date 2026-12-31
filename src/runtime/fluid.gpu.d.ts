import type { Rgb } from './color.js';
import type { Gpu } from './gpu.js';
import type { FluidOptions } from './fluid.js';

export type { FluidOptions } from './fluid.js';

/** WGSL: `cellAt(pos, size)`, a pixel of a field as 0–1 coordinates: itself (`uv`) and its four neighbours (`l`, `r`, `t`, `b`), one cell away. */
export const WGSL_CELL: string;

/** A fluid on the GPU: its velocity and the dye it carries, both with y up (their first row is the bottom). */
export interface Fluid {
	/**
	 * Pushes the fluid at (x, y) (0–1 across, 0–1 up) by (dx, dy), in
	 * velocity-grid cells a second, and adds `dye` ([0, 0, 0] for none).
	 * `radius` is a share of the height (default 0.0025). It is laid at the
	 * next `step`, so it may be called at any time.
	 */
	splat(x: number, y: number, dx: number, dy: number, dye: Rgb, radius?: number): void;
	/** Lays the splats that are waiting, then moves the fluid on by `dt` seconds (0 only lays them). */
	step(encoder: GPUCommandEncoder, dt: number): void;
	/** The dye now, for another shader to read. */
	dye(): GPUTextureView;
	/** The velocity now, in cells a second, for another shader to read. */
	velocity(): GPUTextureView;
	/** The target's width over height, so splats stay round. */
	resize(aspect: number): void;
	/** Frees its textures and buffers. */
	destroy(): void;
}

/** A Stable Fluids solve, still and clear, its shaders compiled. */
export declare function createFluid(gpu: Gpu, options?: FluidOptions): Promise<Fluid>;
