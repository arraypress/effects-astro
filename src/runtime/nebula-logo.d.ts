import type { PaletteName } from './palettes.js';
import type { Mask, ShapeSource } from './shape.js';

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

/** The wake's size, a share of the canvas's. */
export const WAKE_SCALE: number;

/** A splat of the wake, a share of the canvas's height. */
export const WAKE_DOT: number;

/** What is left of the wake after a sixtieth of a second. */
export const WAKE_FADE: number;

/** How far into the gas's life it starts, seconds. */
export const NEBULA_START: number;

/** The settings, filled with the defaults. */
export function nebulaSettings(config: NebulaLogoConfig): {
	colors: string[];
	background: string;
	speed: number;
	glow: number;
	stars: number;
	stir: number;
	scale: number;
};

/** The shape the gas fills, for `drawShape`. */
export function nebulaShape(config: NebulaLogoConfig): ShapeSource;

/** How far every place is from the shape's edge: the field, a byte a pixel (half at the edge, more inside), and how far from the edge it reaches, in heights. */
export function nebulaField(mask: Mask): { sdf: Uint8Array; spread: number };

/** What the pointer does to the gas: a light that follows it, and the marks it leaves. */
export interface NebulaTouch {
	/** The light round the pointer: where it is (0–1, y up) and how strong. */
	at: [number, number, number];
	/** Eases it on a frame towards the pointer over the element (null for none), or out. */
	step(p: { x: number; y: number; inside: boolean } | null): void;
	/** The pointer's path since they were last read, `dt` seconds ago, as splats for the wake: four numbers each, where it is (0–1, y up), its strength and nothing. */
	marks(dt: number): Float32Array;
}

/** The pointer's touch on an effect's element, before the pointer has come. */
export function nebulaTouch(el: HTMLElement): NebulaTouch;

/** Starts a nebula logo in `el`'s canvas. Returns a function that stops it. */
export function nebulaLogo(el: HTMLElement, config: NebulaLogoConfig): () => void;
