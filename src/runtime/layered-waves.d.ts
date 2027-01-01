import type { PaletteName } from './palettes.js';

export interface LayeredWavesConfig {
	/** Two to six CSS hex colours, dealt along the stripes in turn. Default a print's navy, blue, teal, mint and cream. */
	colors?: string[];
	/** A shared palette by name (PALETTES; any case), when there are no `colors`. */
	palette?: PaletteName | (string & {});
	/** The suns' warm colour. Default coral. */
	accent?: string;
	/** Sheets from the top of the canvas to the bottom, 2–12. Default 6. */
	sheets?: number;
	/** Stripes on each, 1–5. Default 3. */
	stripes?: number;
	/** Which way the sheets run, in degrees: 0 level, 14 falling to the right. Default 14. */
	angle?: number;
	/** How high the waves roll: 0 straight, 2 steep. Default 1. */
	swell?: number;
	/** How long the waves are: 2 twice as long. Default 1. */
	length?: number;
	/** Suns behind the sheets, 0–3. Default 1. */
	suns?: number;
	/** How much dry speckle gathers under the edges, 0–1. Default 0.6. */
	speckle?: number;
	/** The paper's tooth over all of it; 0 for none. Default 0.03. */
	grain?: number;
	/** How dark the shadow a sheet throws on the one behind is, 0–1. Default 0.25. */
	shadow?: number;
	/** Seconds until it repeats exactly. Default 30. */
	loop?: number;
	/** Which waves, and where the suns stand, so two canvases differ. Default 0. */
	seed?: number;
	/** Plays it faster or slower; 0 for one still frame. Default 1. */
	speed?: number;
	/** An area dimmed for copy: centre (0–1 from the top left), radius (share of the height), depth (0–1). */
	quiet?: { x?: number; y?: number; radius?: number; depth?: number } | null;
}

/** One sheet of the picture, from the back to the front. */
export interface Sheet {
	/** Its number from the top; 0 is the first that starts inside the canvas. */
	n: number;
	/** Where its edge runs, before the waves, in heights from the middle, down positive. */
	level: number;
	/** Each of its waves', radians to a height. */
	counts: number[];
	/** Where each starts, in radians. */
	starts: number[];
	/** Which way it slides: 1 or -1. */
	way: number;
	/** How far under its edge each stripe but the last stops, in heights. */
	ends: number[];
	/** Its first stripe's colour, by number, and the rest follow */
	ink: number;
	/** by this much each: 1 or -1. */
	next: number;
}

/** The settings' defaults. */
export const LAYER_DEFAULTS: {
	accent: string;
	sheets: number;
	stripes: number;
	angle: number;
	swell: number;
	length: number;
	suns: number;
	speckle: number;
	grain: number;
	shadow: number;
	loop: number;
	seed: number;
	speed: number;
};

/** Most colours the stripes take. */
export const MAX_INKS: number;

/** The stripes' colours, from two to MAX_INKS. */
export function layerColors(config: LayeredWavesConfig): string[];

/** The sheets that cover a canvas of that shape, from the back to the front. */
export function sheetsIn(config: LayeredWavesConfig, aspect: number): Sheet[];

/** Where a sheet's edge is at a place along it (heights from the middle, down positive), and its slope there. */
export function edgeAt(config: LayeredWavesConfig, sheet: Sheet, x: number, time?: number): { y: number; slope: number };

/** The suns: where each stands (along and across the sheets), how big it is and the sheet it is behind. */
export function sunsIn(config: LayeredWavesConfig, aspect: number): { x: number; y: number; r: number; sheet: number }[];

/** A still of the waves as an SVG, for under the canvas: the same sheets, stripes and suns, flat. */
export function wavesStillSvg(config: LayeredWavesConfig, aspect?: number): string;

/** A CSS `background` that stands in where an SVG can't: the same colours as straight bands. */
export function wavesStill(config: LayeredWavesConfig): string;

/** Lays the waves in an element (its first canvas). Returns a function that stops it. */
export function layeredWaves(el: HTMLElement, config: LayeredWavesConfig): () => void;
