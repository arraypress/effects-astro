import type { Rgb } from './color.js';
import type { PaletteName } from './palettes.js';
import type { ShapeSource } from './shape.js';

export interface PointCloudConfig {
	/** The word drawn in dots. */
	text?: string;
	/** Its CSS font, without the size. Default: the page's, bold. */
	font?: string;
	/** An image (an SVG logo) to draw in dots instead. */
	src?: string;
	/** Where the word sits, each 0–1 from the top left. Default across the middle. */
	area?: { x: number; y: number; width: number; height: number };
	/** The word's dots, then the clouds' low and high colours. Default white, deep blue, sky blue. */
	colors?: string[];
	/** A shared palette by name (`PALETTES`, any case), when there are no `colors`. */
	palette?: PaletteName | (string & {});
	/** The ground. Default `#020205`. */
	background?: string;
	/** Dots across the word's grid. Default 110. */
	columns?: number;
	/** A word dot's size, a share of the grid's spacing. Default 0.72. */
	dot?: number;
	/** How many sheets of point cloud. Default 9. */
	sheets?: number;
	/** A cloud point's size, CSS px. Default 2.2. */
	pointSize?: number;
	/** Tracker boxes locking onto the word, a detector's debug look (try 4); 0 for none. Default 0. */
	trackers?: number;
	/** How far the scene tilts towards the pointer. Default 1. */
	tilt?: number;
}

/** The settings, filled with the defaults; `grid` is how many of the word's dots the whole canvas would take across. */
export function cloudSettings(config: PointCloudConfig): {
	colors: string[];
	background: string;
	area: { x: number; y: number; width: number; height: number };
	grid: number;
	dot: number;
	sheets: number;
	pointSize: number;
	trackers: number;
	tilt: number;
};

/** The word's colour and the clouds' low and high as channels, those not given filled in. */
export function cloudColors(colors: string[]): { word: Rgb; low: Rgb; high: Rgb };

/** The shape drawn in dots, for `drawShape`. */
export function cloudShape(config: PointCloudConfig): ShapeSource;

/** The sheets of point cloud as particle data, four numbers a point: its place on the sheet, the sheet's index and a seed. Fewer points on a phone. */
export function cloudSheets(sheets: number): number[];

/** Everything the scene is drawn from, four numbers a point: the sheets, then the word's dots (x, y pairs, 0–1, y up), marked −1 where a sheet has its index. */
export function cloudPoints(sheets: number[], dots: Float32Array): Float32Array;

/** How the scene turns, eased frame by frame. */
export interface CloudTurn {
	/** About the vertical axis, radians. */
	y: number;
	/** About the horizontal axis, radians. */
	x: number;
	/** Moves it on a frame, `t` seconds in, with the pointer over the element (or null). */
	step(t: number, p: { x: number; y: number; inside: boolean } | null): void;
}

/** A scene facing front, swaying by itself; `amount` is how far it tilts towards the pointer. */
export function cloudTurn(amount: number): CloudTurn;

/** Tracker boxes that lock onto parts of the word. */
export interface WordTrackers {
	/** Gives them the word's dots (x, y pairs, 0–1, y up); each locks on afresh. */
	watch(dots: Float32Array): void;
	/** Puts the boxes over the word where the shader draws it, `t` seconds in; a lock that has run out moves to another part. */
	place(t: number, turn: { x: number; y: number }, aspect: number): void;
	/** Removes them. */
	destroy(): void;
}

/** `count` tracker boxes in the effect's element, watching nothing yet. */
export function wordTrackers(el: HTMLElement, count: number): WordTrackers;

/** How large a dot of the word is, CSS px (at least 2): `dot` a share of the spacing of `grid` dots across a canvas `width` CSS px wide. */
export function wordDotSize(dot: number, grid: number, width: number): number;

/** Starts a point cloud in `el`'s canvas. Returns a function that stops it. */
export function pointCloud(el: HTMLElement, config: PointCloudConfig): () => void;
