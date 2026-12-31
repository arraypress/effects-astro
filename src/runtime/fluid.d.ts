import type { Rgb } from './color.js';
import type { Gpu } from './gpu.js';

export interface FluidOptions {
	/** Swirl kept alive between strokes (vorticity confinement). Default 28. */
	curl?: number;
	/** How fast motion dies away, per second. Default 0.25. */
	velocityFade?: number;
	/** How fast the dye fades, per second. Default 0.55. */
	inkFade?: number;
	/** How much the dye spreads and softens as it moves, 0–1. Default 0. */
	diffusion?: number;
}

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
export function createFluid(gpu: Gpu, options?: FluidOptions): Promise<Fluid>;

export interface StirOptions {
	/** The ink's palette, looped through as it is laid. */
	colors: Rgb[];
	/** How hard the pointer pushes the fluid. Default 1. */
	force?: number;
	/** How much ink a stroke leaves, 0 for none. Default 0.16. */
	trail?: number;
	/** Whether a click or tap drops a bloom of ink. Default true. */
	drops?: boolean;
	/** The size of a stroke's splats and of a drop, 1 as standard. */
	radius?: number;
	/** Clicks on these are theirs, not the fluid's. Default: links, buttons, form fields and `[data-effect-ignore]`. */
	ignore?: string;
}

/**
 * Connects a fluid to the pointer over `el`. Call `update(dt)` each frame
 * before `fluid.step`; `setColors` changes the ink; `destroy` stops listening.
 */
export function stir(fluid: Pick<Fluid, 'splat'>, el: HTMLElement, options: StirOptions): {
	update(dt: number): void;
	/** Drops ink at a point in the fluid's 0–1 space, as a click would. */
	bloom(x: number, y: number): void;
	setColors(colors: Rgb[]): void;
	destroy(): void;
};

/** WGSL: `cellAt(pos, size)`, a pixel of a field as 0–1 coordinates: itself (`uv`) and its four neighbours (`l`, `r`, `t`, `b`), one cell away. */
export const WGSL_CELL: string;
