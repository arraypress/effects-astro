import type { PaletteName } from './palettes.js';
import type { Wipe } from './rain-on-glass/wipe.js';

export interface RainOnGlassConfig {
	/** The photo behind the glass (same origin, or served with CORS). */
	src: string;
	/** How much rain, 0–1: beads on the glass and drops running down it. Default 0.6. */
	rain?: number;
	/** How soft the photo is behind the glass, 0–1. Default 0.6. */
	blur?: number;
	/** How thick the condensation is, 0–1. Default 0.5. */
	fog?: number;
	/** How fast the drops run and the beads come and go, 0–3. Default 1. */
	speed?: number;
	/** The pointer wipes a clear patch that fogs back over. Default true. */
	interactive?: boolean;
	/** The colour of the fog. Default `#a3b8cc`. */
	tint?: string;
	/** How strongly the photo's lights open into bokeh discs, 0–1. Default 0.6. */
	bokeh?: number;
	/** Colours for the bokeh discs. Default: each light's own colour. */
	colors?: string[];
	/** A shared palette by name (`PALETTES`, any case), when there are no `colors`. */
	palette?: PaletteName | (string & {});
}

/** The settings when none are given. */
export declare const RAIN_DEFAULTS: Readonly<Required<Omit<RainOnGlassConfig, 'src' | 'colors' | 'palette'>>>;

/** CSS pixels to a unit of glass, the scale the drops are sized in. */
export declare const UNIT: number;

/** The settings with the defaults in, the shares held to 0–1. */
export type RainSettings = typeof RAIN_DEFAULTS & RainOnGlassConfig;

/** Fills the settings in. */
export declare function rainSettings(config: RainOnGlassConfig): RainSettings;

/** What moves on the glass, apart from the drops themselves. */
export interface Pane {
	/** Fogs all of it, for a canvas of a new size; gives the new grid of where it is wiped. */
	refog(canvas: { width: number; height: number }): Wipe;
	/** Wipes it where the pointer has been and lets the fog back over `dt` seconds; true when the grid changed. */
	step(dt: number, still: boolean): boolean;
	/** Fades the picture in over `dt` seconds (at once for a still frame); gives how far in it is, 0–1, eased. */
	fade(dt: number, still: boolean): number;
	/** The rain's clock at a frame's time (ms), seconds. */
	time(now: number, still: boolean): number;
}

/** Watches the glass in an element. */
export declare function rainPane(el: HTMLElement, settings: Pick<RainSettings, 'interactive' | 'speed'>): Pane;

/** The photo as it is put on the GPU: itself, or a smaller copy when it is larger than any screen needs. */
export declare function photoCopy(photo: HTMLImageElement): HTMLImageElement | HTMLCanvasElement;

/** Starts rain on glass in `el`'s canvas. Returns a function that stops it. */
export function rainOnGlass(el: HTMLElement, config: RainOnGlassConfig): () => void;
