import type { PaletteName } from './palettes.js';
import type { Mask, ShapeSource } from './shape.js';

export interface NeonSwarmConfig {
	/** A word (or a character) to gather the swarm into. */
	text?: string;
	/** Its CSS font, without the size. Default: the page's, bold. */
	font?: string;
	/** An image (an SVG logo, a PNG) to gather it into instead. */
	src?: string;
	/** Where the shape sits, each 0–1 from the top left. Default the right half. */
	area?: { x: number; y: number; width: number; height: number };
	/** The palette across the swarm, three colours. Default neon cyan, lime, magenta. */
	colors?: string[];
	/** A shared palette by name (`PALETTES`, any case), when there are no `colors`. */
	palette?: PaletteName | (string & {});
	/** The ground. Default `#030406`. */
	background?: string;
	/** How many particles (half on phones). Default 6000. */
	count?: number;
	/** A particle's glowing core, CSS px. Default 2.4. */
	size?: number;
	/** How long the trails are, 0 (none) to 0.95. Default 0.82. */
	trail?: number;
	/** How far the swarm drifts and breathes round the shape; 0 holds it still. Default 1. */
	flow?: number;
	/** How hard the pointer scatters them; 0 for not at all. Default 1. */
	scatter?: number;
}

/** How many times each particle is drawn along its path a frame. */
export const STAMPS: number;

/** The settings, filled with the defaults; `count` halved on phones. */
export interface NeonSwarmSettings {
	colors: string[];
	background: string;
	area: { x: number; y: number; width: number; height: number };
	count: number;
	size: number;
	trail: number;
	flow: number;
	scatter: number;
}

/** Fills the settings with the defaults. */
export function swarmSettings(config: NeonSwarmConfig): NeonSwarmSettings;

/** The shape the swarm gathers into, for `drawShape`. */
export function swarmShape(config: NeonSwarmConfig): ShapeSource;

/** The faint wash behind the shape: its middle (0–1, y up) and its reach, in heights. */
export function swarmWash(area: { x: number; y: number; width: number; height: number }, aspect: number): [number, number, number];

/** The flock: its particles, their homes on the shape, and where they are now. */
export interface NeonFlock {
	/** Whether it has a shape to hold yet. */
	homed: boolean;
	/** Gives it a shape: settled on it at once for a still frame; otherwise it streams there, the first time from a loose cloud. */
	gather(mask: Mask, aspect: number, still: boolean): void;
	/** Moves it on by `dt` seconds, away from the pointer over the element (or null). */
	step(dt: number, aspect: number, p: { x: number; y: number; inside: boolean } | null): void;
	/** What to draw: each particle `STAMPS` times along the way it came in the last `dt` seconds. Four numbers each: where it is (in heights, y up), a seed and its speed. */
	stamps(dt: number): Float32Array;
}

/** A flock with no shape yet. */
export function neonFlock(settings: NeonSwarmSettings): NeonFlock;

/** Starts a neon swarm in `el`'s canvas. Returns a function that stops it. */
export function neonSwarm(el: HTMLElement, config: NeonSwarmConfig): () => void;
