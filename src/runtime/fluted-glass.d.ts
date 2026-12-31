import type { PaletteName } from './palettes.js';

export interface FlutedGlassConfig {
	/** The blooms' colours, the one that follows the pointer first. Default blue, cyan, amber. */
	colors?: string[];
	/** A shared palette by name (`PALETTES`, any case), when there are no `colors`. */
	palette?: PaletteName | (string & {});
	/** The ground behind the glass. Default `#f4f4f5`. */
	background?: string;
	/** The flutes' slant, degrees from vertical. Default -35. */
	angle?: number;
	/** Flutes across the longer side. Default 9. */
	frequency?: number;
	/** 0: flat flutes with sharp seams; 1: a gentle curve all across. Default 0.5. */
	softness?: number;
	/** How hard each flute bends what is behind it. Default 1.5. */
	refraction?: number;
	/** How far the colours part at the seams; 0 for none. Default 0.6. */
	dispersion?: number;
	/** The highlight along each flute; 0 for none. Default 0.35. */
	highlight?: number;
	/** How strong the blooms are. Default 1. */
	bloom?: number;
}

/** The settings as the shader takes them, filled with the defaults; `ribDir` is the direction across the flutes. */
export function flutedSettings(config: FlutedGlassConfig): {
	ground: string;
	ribDir: [number, number];
	frequency: number;
	strength: number;
	refraction: number;
	dispersion: number;
	softness: number;
	highlight: number;
};

/** The three blooms' colours (0–1), the one that follows the pointer first (fewer repeat). */
export function flutedBlooms(config: FlutedGlassConfig): number[][];

/** Where the main bloom is, easing towards the pointer or round a slow loop: call it once a frame with the time (seconds); 0–1 from the bottom left. */
export function flutedPointer(el: HTMLElement): (t: number, still: boolean) => [number, number];

/** Starts fluted glass in `el`'s canvas. Returns a function that stops it. */
export function flutedGlass(el: HTMLElement, config: FlutedGlassConfig): () => void;
