import type { PaletteName } from './palettes.js';

/** One fan of lines. */
export interface MoireFan {
	/** Where the fan spreads from, 0–1 from the top left; outside the canvas is fine. */
	at: [number, number];
	/** The direction of its middle line where it crosses the canvas's middle, in degrees (0 to the right, 90 down). Default straight at the middle. */
	aim?: number;
}

export interface MoireLinesConfig {
	/** Three CSS hex colours: the first fan's lines, the second's (a third fan takes the first's), and where they meet. Default cobalt. */
	colors?: string[];
	/** A shared palette by name (`PALETTES`, any case), when there are no `colors`. */
	palette?: PaletteName | (string & {});
	/** The ground. Default '#04061a'. */
	background?: string;
	/** Two or three fans. Default two from below on the left, a little apart, crossing at a slant in the middle. */
	fans?: MoireFan[];
	/** Lines in each fan. Default 90. */
	lines?: number;
	/** Each fan's opening, in degrees. Default 70. */
	spread?: number;
	/** The lines' width in CSS pixels. Default 1.2. */
	width?: number;
	/** How far the lines curl as they go out, radians per height either side of the middle; 0 for straight. Default 0.35. */
	bend?: number;
	/** How far each fan sways either side of its aim, opposite ways, in degrees. Default 3. */
	drift?: number;
	/** Seconds for one sway there and back: it repeats exactly. Default 20. */
	loop?: number;
	/** How much brighter each fan is along its middle than at its edges, 0–1. Default 0.4. */
	glow?: number;
	/** How far the lines fade toward their ends, away from the canvas's middle, 0–1. Default 0.5. */
	fade?: number;
	/** Fine grain over all of it; 0 for none. Default 0.03. */
	grain?: number;
	/** Where in its sway each fan starts, so two canvases differ. Default 0. */
	seed?: number;
	/** Plays every clock faster or slower; 0 for one still frame. Default 1. */
	speed?: number;
	/** An area dimmed for copy: centre (0–1 from the top left), radius (share of the height), depth (0–1). */
	quiet?: { x?: number; y?: number; radius?: number; depth?: number } | null;
}

/** The settings' defaults, shared by the shader and the JS twin. */
export declare const MOIRE_DEFAULTS: {
	background: string;
	fans: MoireFan[];
	lines: number;
	spread: number;
	width: number;
	bend: number;
	drift: number;
	loop: number;
	glow: number;
	fade: number;
	grain: number;
	seed: number;
};

/** The most fans the shader draws. */
export declare const MAX_FANS: number;
/** The settings, filled with the defaults, with two or three fans. */
export declare function moireSettings(config: MoireLinesConfig): typeof MOIRE_DEFAULTS & { speed: number };

/** Each fan's point and how far it is from the canvas's middle, in heights from the middle (x right, y down). */
export declare function fansIn(config: MoireLinesConfig, aspect: number): { x: number; y: number; reach: number }[];

/** Each fan's middle line at a time, where it crosses the canvas's middle, in radians (0 to the right, down positive). */
export declare function turnsAt(config: MoireLinesConfig, aspect: number, time?: number): number[];

/** A fan's lines at a point (heights from the middle, y down): how much of a pixel they cover there, times how bright the fan is. */
export declare function fanAt(config: MoireLinesConfig, index: number, x: number, y: number, view: { aspect: number; height: number; time?: number }): number;

/** The three colours as the shader takes them: the first fan's, the second's, and where they meet. */
export declare function moireColors(config: MoireLinesConfig): [string, string, string];

/** A CSS `background` that stands in before the shader starts and without WebGL (`aspect`, width over height, default 0.8). */
export declare function moireStill(config: MoireLinesConfig, aspect?: number): string;

/** Starts the fans on an element (its first canvas). Returns a function that stops it. */
export declare function moireLines(el: HTMLElement, config: MoireLinesConfig): () => void;
