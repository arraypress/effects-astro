import type { PaletteName } from './palettes.js';

export interface NebulaLogoConfig {
	/** A word (or a character) to fill with gas. */
	text?: string;
	/** Its CSS font, without the size. Default: the page's, bold. */
	font?: string;
	/** An image (an SVG logo, a PNG) to fill instead. */
	src?: string;
	/** Where the shape sits, each 0–1 from the top left. Default the right half. */
	area?: { x: number; y: number; width: number; height: number };
	/** The gas's palette, three colours; the first, darkened, is also the thin gas's. Default teal, amber, rose. */
	colors?: string[];
	/** A shared palette by name (`PALETTES`, any case), when there are no `colors`. */
	palette?: PaletteName | (string & {});
	/** The ground. Default `#05070a`. */
	background?: string;
	/** How fast the gas drifts. Default 1. */
	speed?: number;
	/** The rim and the halo leaking past the edge; 0 for neither. Default 1. */
	glow?: number;
	/** How many stars twinkle inside; 0 for none. Default 1. */
	stars?: number;
	/** How much the pointer stirs and brightens the gas; 0 for not at all. Default 1. */
	stir?: number;
	/** Share of the pixel ratio the gas is drawn at: it is soft, so a little below full costs nothing visible and saves most of the work. Default 0.6. */
	scale?: number;
}

/** What the pointer does to the gas: a light that follows it, and the marks it leaves. */
export interface NebulaTouch {
	/** The light round the pointer: where it is (0–1, y up) and how strong. */
	at: [number, number, number];
	/** Eases it on a frame towards the pointer over the element (null for none), or out. */
	step(p: { x: number; y: number; inside: boolean } | null): void;
	/** The pointer's path since they were last read, `dt` seconds ago, as splats for the wake: four numbers each, where it is (0–1, y up), its strength and nothing. */
	marks(dt: number): Float32Array;
}

/** Starts a nebula logo in `el`'s canvas. Returns a function that stops it. */
export function nebulaLogo(el: HTMLElement, config: NebulaLogoConfig): () => void;
