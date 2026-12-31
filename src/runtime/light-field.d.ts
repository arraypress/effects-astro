import type { FluidOptions, StirOptions } from './fluid.js';
import type { PaletteName } from './palettes.js';

export interface LightFieldConfig {
	/** The light's three colours, as CSS hex. Default the palette's, or Lumetri's. */
	colors?: string[];
	/** A shared palette by name (`PALETTES`, any case), when there are no `colors`. */
	palette?: PaletteName | (string & {});
	/** The caustic bands' colour. Default the palette's glint, or a warm white, `#fff3c4`. */
	glint?: string;
	/** How fast the light moves. Default 1. */
	speed?: number;
	/** How strongly the pointer bends the light; 0 for not at all. Default 1. */
	lens?: number;
	/** Split the colours at the edges. Default true; always off on phones. */
	prism?: boolean;
	/** The fluid under the light: false for none, or its settings. Default true. */
	fluid?: boolean | { trail?: number; drops?: boolean; force?: number; fade?: number; diffusion?: number; radius?: number; curl?: number; ignore?: string };
	/** An area where the light dims: centre (0–1 from the top left), radius (share of the height), depth (0–1). */
	quiet?: { x?: number; y?: number; radius?: number; depth?: number } | null;
	/** How much the corners darken, 0–1. Default 0.45. */
	vignette?: number;
	/** Film grain. Default 0.035. */
	grain?: number;
	/** Share of the pixel ratio drawn at. Default 0.5. */
	scale?: number;
}

/** The settings a light field runs with, every default filled in; `fluid` and `stir` are what `createFluid` (null for no fluid) and `stir` take. */
export interface LightSettings {
	colors: string[];
	glint: string;
	speed: number;
	lens: number;
	prism: boolean;
	vignette: number;
	grain: number;
	scale: number;
	fluid: FluidOptions | null;
	stir: StirOptions;
}

/** What moves in the light from frame to frame. */
export interface LightState {
	/** The lens, in canvas pixels, y up. */
	mouse: { x: number; y: number };
	/** How far the button held down has swelled it, 0–1. */
	press: number;
	/** How much the pointer is over the light, 0–1. */
	active: number;
	/** The palette and the glint now: three Oklab colours, then the glint in sRGB. */
	colours: Float32Array;
}

/** How far into its field the light starts, ms. */
export const HEAD_START: number;

/** Fills a light field's settings in. */
export function lightSettings(config: LightFieldConfig): LightSettings;

/** The light's lens and colours, easing to where they are headed. */
export function lightMotion(el: HTMLElement, settings: LightSettings): {
	state: LightState;
	/** Hears the button, which swells the lens; returns how to stop. */
	listen(): () => void;
	/** Moves it all on by `dt` seconds, the lens to the pointer where it may `follow` it, else to its rest. */
	frame(canvas: { width: number; height: number }, follow: boolean, now: number, dt: number): void;
	/** Heads for new colours, or takes them at once. */
	recolour(next: { colors: string[]; glint?: string }, atOnce: boolean): void;
};

/** Starts a light field in `el`'s canvas. Returns a function that stops it. */
export function lightField(el: HTMLElement, config: LightFieldConfig): () => void;
