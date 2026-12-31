import type { Gpu, SamplerKind } from './gpu.js';
import type { UniformValue } from './uniforms.js';

/** What an effect's callbacks are given: one start of the effect on one device. */
export interface Stage {
	gpu: Gpu;
	canvas: HTMLCanvasElement;
	/** This frame's commands (in `update`, `frame` and `after`). */
	encoder: GPUCommandEncoder;
	/** Sets some of the shader's uniforms; they keep until changed. */
	set(values: Record<string, UniformValue>): void;
	/** Sets some of the shader's textures. */
	bind(textures: Record<string, GPUTextureView>): void;
	/** Has something destroyed when the stage stops (at once, if it already has). Returns it. */
	keep<T extends { destroy(): void }>(made: T): T;
	/** True with prefers-reduced-motion or the `still` option: one frame, redrawn on changes. */
	still: boolean;
	/** The pixel ratio the canvas is drawn at. */
	ratio: number;
}

/** What the caller holds, from before the device is there until after it has gone. */
export interface StageHandle {
	canvas: HTMLCanvasElement;
	still: boolean;
	/** Draws a frame now (for still stages after a change); nothing before the first. */
	redraw(): void;
}

export interface StageOptions {
	/** The effect's WGSL: a fragment entry `fs`. `u.res`, the canvas size in pixels, is set for it. Left out by an effect that is all geometry, drawn in `after` on a clear canvas. */
	shader?: string;
	/** What it reads as `u.name`, with their WGSL types (`res` is added). */
	uniforms?: Record<string, string>;
	/** The pictures it reads, each with its sampler's kind. */
	textures?: Record<string, SamplerKind>;
	/** Transparent (premultiplied) or opaque canvas. Default true. */
	alpha?: boolean;
	/** Share of the pixel ratio to draw at. Default 1. */
	scale?: number;
	/** Draw at most this many frames a second (0: every frame); a recording's held frames always draw. Default 0. */
	fps?: number;
	/** Lower the resolution while frames run slow, down to half. Default true. */
	adaptive?: boolean;
	/** Smooth the edges of geometry drawn into it: passes drawn in `after` then take `samples: 4`. Default false. */
	antialias?: boolean;
	/** Give the canvas a depth buffer, empty at the start of each frame: passes drawn in `after` then say what they do with it (`depth`). Default false. */
	depth?: boolean;
	/** The effect sizes the canvas itself, in `resize` (`dotCanvas`): every resize of the element then reaches it. Default false. */
	ownSize?: boolean;
	/** Draw one frame (again after each resize and redraw) and never join the loop, as with prefers-reduced-motion; an export can still hold it. Default false. */
	still?: boolean;
	/** Once a device (again on a new one if it is lost): make what belongs to it. Returns a clean-up, or false when the effect cannot run here. May wait. */
	setup?(stage: Stage): void | false | (() => void) | Promise<void | false | (() => void)>;
	/** After each resize, and before the first frame. */
	resize?(stage: Stage): void;
	/** Each frame, first: other passes. */
	update?(stage: Stage, now: number, dt: number): void;
	/** Each frame: set the uniforms and textures that change. */
	frame?(stage: Stage, now: number, dt: number): void;
	/** Each frame, after the effect's shader: draw on top of it. */
	after?(stage: Stage, now: number, dt: number, render: GPURenderPassEncoder): void;
	/** When the effect can't run here or can't go on and the canvas has been removed: put away, or show, what goes with that. It may be called before `createStage` returns. */
	giveUp?(): void;
}

/** Starts a full-canvas WebGPU effect in `el`'s canvas, at once and by itself. `stage` is null in a browser without WebGPU (the canvas is removed, and the still stays). */
export declare function createStage(el: HTMLElement, options: StageOptions): { stage: StageHandle | null; stop(): void };

export { SLOW_FPS } from './pacing.js';
