import type { PaletteName } from './palettes.js';

export interface SilkRibbonConfig {
	/** The satin's colours, shaded from the darkest to the lightest whatever their order. Default hot pink, coral, peach. */
	colors?: string[];
	/** A shared palette by name (`PALETTES`, any case), when there are no `colors`. */
	palette?: PaletteName | (string & {});
	/** The ground around the ribbon. Default `#f6f4f1`. */
	background?: string;
	/** Where the ribbon runs. Default `right`. */
	side?: 'right' | 'left' | 'center';
	/** How tightly it turns along its length; 0 lies flat. Default 1. */
	twist?: number;
	/** How deep the folds along it are; 0 for flat satin. Default 1. */
	folds?: number;
	/** The soft out-of-focus glow behind it; 0 for none. Default 1. */
	glow?: number;
	/** How fast the folds move. Default 1. */
	speed?: number;
}

/** Where the ribbon's clock starts, seconds: the first (and the still) frame shows a twist. */
export const RIBBON_START: number;

/** The satin's three colours as the shader takes them: nine channels in Oklab, darkest first. */
export function ribbonPalette(config: SilkRibbonConfig): Float32Array;

/** The settings, filled with the defaults, with the side's number (1 right, -1 left, 0 the middle). */
export function ribbonSettings(config: SilkRibbonConfig): { background: string; side: number; twist: number; folds: number; glow: number; speed: number };

/** How the folds lean towards the pointer: call it once a frame for how far, and where along the ribbon. */
export function ribbonLean(el: HTMLElement, side: number): (still: boolean) => [number, number];

/** Starts a silk ribbon in `el`'s canvas. Returns a function that stops it. */
export function silkRibbon(el: HTMLElement, config: SilkRibbonConfig): () => void;
