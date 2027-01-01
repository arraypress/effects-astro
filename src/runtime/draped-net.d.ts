import type { PaletteName } from './palettes.js';

/** A hanging sheet in folds, or a funnel rolled over its lip. */
export type NetShape = 'folds' | 'funnel';

export interface DrapedNetConfig {
	/** Three CSS hex colours: the net far off, near, and where it crowds. Default lime. */
	colors?: string[];
	/** A shared palette by name (PALETTES; any case), when there are no `colors`. */
	palette?: PaletteName | (string & {});
	/** The ground behind the net. Default '#050703'. */
	background?: string;
	/** A hanging sheet in folds, or a funnel rolled over its lip. Default 'folds'. */
	shape?: NetShape;
	/** Cells of the net in a height's length of it, flat. Default 72. */
	mesh?: number;
	/** The lines' width in CSS px. Default 0.9. */
	width?: number;
	/** The way the folds run, in degrees from upright, clockwise (`funnel`: how far the whole of it is turned). Default -24. */
	angle?: number;
	/** How deep the folds are: 0 flat, 1 doubled over here and there, 1.5 doubled over mostly (`funnel`: how much its lip ripples). Default 1. */
	fold?: number;
	/** How far the folds draw together towards one end, 0–0.85 (`funnel`: how far the throat narrows). Default 0.6. */
	gather?: number;
	/** Where a funnel's throat is, 0–1 from the top left; outside the canvas is fine. Default [0.66, 0.7]. */
	centre?: [number, number];
	/** Seconds until it repeats exactly. Default 24. */
	loop?: number;
	/** Where the folds lie, so two canvases differ. Default 0. */
	seed?: number;
	/** Plays it faster or slower; 0 for one still frame. Default 1. */
	speed?: number;
	/** An area dimmed for copy: centre (0–1 from the top left), radius (share of the height), depth (0–1). */
	quiet?: { x?: number; y?: number; radius?: number; depth?: number } | null;
}

/** The shapes, in the order the shader numbers them. */
export const NET_SHAPES: readonly ['folds', 'funnel'];

/** The settings' defaults, shared by the shader and the JavaScript twin. */
export const NET_DEFAULTS: {
	background: string;
	shape: NetShape;
	mesh: number;
	width: number;
	angle: number;
	fold: number;
	gather: number;
	centre: [number, number];
	loop: number;
	seed: number;
	speed: number;
};

/** How much net there is for a canvas of that shape, across and along, in heights of it. */
export function netSize(config: DrapedNetConfig, aspect: number): [number, number];

/** Where a place on the net is at a time: on the canvas in heights from the middle (y down), and its depth toward the eye. */
export function netAt(config: DrapedNetConfig, a: number, l: number, aspect: number, time?: number): { x: number; y: number; z: number };

/** The net's three colours as the shader takes them: far, near and crowded. */
export function netColors(config: DrapedNetConfig): [string, string, string];

/** A CSS `background` that stands in before the shader starts and without WebGPU: a fine mesh over bands, or rings about a throat. */
export function netStill(config: DrapedNetConfig): string;

/** Hangs the net in an element (its first canvas). Returns a function that stops it. */
export function drapedNet(el: HTMLElement, config: DrapedNetConfig): () => void;
