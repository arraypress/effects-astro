import type { Rgb } from './color.js';

/** The edges that are struck. */
export type SparkEdges = 'both' | 'top' | 'bottom';

export interface RicochetSparksConfig {
	/** What the sparks cool to and glow in, a CSS hex colour. Default '#ff4fcb'. */
	color?: string;
	/** The ground, painted everywhere: on a light one the sparks are ink, not light. Default '#000000'. */
	background?: string;
	/** A fresh spark's colour. Default the sparks' own nearly white, or on a light ground a deeper one. */
	hot?: string;
	/** The edges that are struck. Default 'both'. */
	edges?: SparkEdges;
	/** How hard it plays, 0–1: strikes, wind, and how often the sparks lie flat. Default 0.9. */
	energy?: number;
	/** Beats a minute on which every edge is struck at once, 0–400; 0 for none. Default 120. */
	beat?: number;
	/** The furthest a spark shows from its edge, a share of the height, 0.08–0.45. Default 0.24. */
	reach?: number;
	/** How strong the glow round each spark is, 0–1. Default 0.3. */
	glow?: number;
	/** The size of everything: sparks, flashes and leaps. Default 1. */
	scale?: number;
	/** Flies right to left. Default false. */
	flip?: boolean;
	/** Which sparks, so two canvases differ. Default 0. */
	seed?: number;
	/** Plays it faster or slower; 0 for one still frame. Default 1. */
	speed?: number;
}

/** What struck an edge: the edge it runs along, how many strikes are left, how hard the next is, and what brings it back. */
export interface Skip {
	edge: number;
	left: number;
	power: number;
	pull: number;
}

/** A spark: where it is, its speed, its life and age in seconds, its look, and the path it has flown (x, y and when, in turn). */
export interface Spark {
	x: number;
	y: number;
	vx: number;
	vy: number;
	life: number;
	age: number;
	width: number;
	bright: number;
	lane: number;
	ember: boolean;
	forks: boolean;
	bounces: number;
	skip: Skip | null;
	path: number[];
}

/** The flash of a strike. */
export interface Flash {
	x: number;
	y: number;
	power: number;
	age: number;
}

export interface Sparks {
	/** The frame's width and height, in the simulation's units (`SPARKS_HEIGHT` high at scale 1). */
	width: number;
	height: number;
	/** The furthest a spark shows from its edge. */
	depth: number;
	sparks: Spark[];
	flashes: Flash[];
	/** Seconds run. */
	clock: number;
	/** Seconds of its path each spark shows, as a shutter left open would. */
	open: number;
	/** How flat the sparks lie, 0–1. */
	flat: number;
	/** Moves the sparks on by some seconds. */
	step(dt: number): void;
}

/** The settings' defaults. */
export const SPARKS_DEFAULTS: {
	color: string;
	background: string;
	hot: string | undefined;
	edges: SparkEdges;
	energy: number;
	beat: number;
	reach: number;
	glow: number;
	scale: number;
	flip: boolean;
	seed: number;
};

/** The frame's height in the simulation's units at scale 1. */
export const SPARKS_HEIGHT: number;

/** The most sparks at once. */
export const SPARKS_MOST: number;

/** Makes the sparks for a frame of a shape (width over height), already flying. */
export function createSparks(config: RicochetSparksConfig, aspect: number): Sparks;

/** The part of a spark's path that shows, newest first: x, y and how far along (0 where the shutter opened, 1 now), in turn. */
export function streakOf(field: Sparks, spark: Spark, out?: number[]): number[];

/** Writes the sparks' triangles (seven floats a corner) and gives how many corners there are. */
export function sparksMesh(field: Sparks, room: (size: number) => Float32Array): number;

/** The colours a spark passes through as it cools, and whether they are ink on a light ground. */
export function sparkColors(config: RicochetSparksConfig): { hot: Rgb; warm: Rgb; cool: Rgb; spent: Rgb; ink: boolean };

/** A CSS `background` that stands in before the shader starts and without WebGPU: the ground, with a faint glow along each struck edge. */
export function sparksStill(config: RicochetSparksConfig): string;

/** The first frame as SVG, for under the canvas: the brightest sparks as fine lines over a faint wide one. */
export function sparksStillSvg(config: RicochetSparksConfig, aspect: number, most?: number): string;

/** Starts the sparks on an element (its first canvas). Returns a function that stops it. */
export function ricochetSparks(el: HTMLElement, config: RicochetSparksConfig): () => void;
