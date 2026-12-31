import type { Rgb } from './color.js';
import type { PaletteName } from './palettes.js';

export interface GlassGlyphConfig {
	/** The character or word to make of glass. */
	text?: string;
	/** Its CSS font, without the size. Default: the page's, bold. */
	font?: string;
	/** An image (an SVG logo) to make of glass instead. */
	src?: string;
	/** Where the shape sits, each 0–1 from the top left. Default the right half. */
	area?: { x: number; y: number; width: number; height: number };
	/** Where the beams of light cross, each 0–1 from the top left. Default two fifths of the way into the shape's area, a little below its middle. */
	light?: { x: number; y: number };
	/** The light's colour, then the glass's tint. Default acid green, white. */
	colors?: string[];
	/** A shared palette by name (`PALETTES`, any case), when there are no `colors`. */
	palette?: PaletteName | (string & {});
	/** The ground. Default `#050505`. */
	background?: string;
	/** How hard the glass bends what is behind it, most of all across its bevels, 0–2. Default 1. */
	refraction?: number;
	/** How wide the bevel round the edge is, a share of the height, 0.01–0.1. Default 0.035. */
	thickness?: number;
	/** How much the glass magnifies the light behind it, 1–1.3. Default 1.04. */
	zoom?: number;
	/** How far the colours part where it bends, 0–2; 0 for none. Default 0.6. */
	aberration?: number;
	/** Frosted glass: how much more the light through it is blurred, 0–1. Default 0. */
	frost?: number;
	/** How much the glass takes the tint colour, 0–1. Default 0.1. */
	tint?: number;
	/** The lit rims and the glints, 0–2. Default 0.8. */
	highlight?: number;
	/** How much the bevels mirror the light, 0–1. Default 0.5. */
	fresnel?: number;
	/** Where the light on the rims comes from, degrees, 0–360 (0 right, 90 top). Default 135. */
	lightAngle?: number;
	/** How strong the coloured light is, 0–2. Default 1. */
	glow?: number;
	/** How much of the light shows outside the glass, 0–1: 0 is a black ground, 1 the full beams. Default 0.1. */
	ambient?: number;
	/** Dither the light outside the glass into dots where it fades. Default false. */
	halftone?: boolean;
	/** How far the slab turns on its own and away from the pointer, 0–2; 0 holds it still. Default 1. */
	sway?: number;
}

/** The settings when none are given. */
export declare const GLYPH_DEFAULTS: Readonly<Required<Omit<GlassGlyphConfig, 'text' | 'font' | 'src' | 'light' | 'colors' | 'palette'>>>;

/** The colours as the shader takes them, RGB 0–1: the light's, the light's in the smoked glass, and the glass's own. */
export interface GlyphColors {
	glow: Rgb;
	glass: Rgb;
	tint: Rgb;
}

/** Works out the colours from the light's and the glass's tint (the light's again without one). */
export declare function glyphColors(colors: string[]): GlyphColors;

/** The colours an effect starts with: its own, its palette's, or the defaults. */
export declare function startColors(config: GlassGlyphConfig): GlyphColors;

/** How finely the shape's field is drawn for a canvas: its size in pixels, and how far from the shape's edge it reaches in them. */
export declare function glyphFieldSize(canvas: { width: number; height: number }): { width: number; height: number; reach: number };

/** Draws the shape's signed distance, one byte a pixel, rows from the top: 0.5 at its edge, more inside. */
export declare function glyphField(config: GlassGlyphConfig, size: { width: number; height: number; reach: number }): Promise<Uint8Array>;

/** How the slab turns, on its own and away from the pointer over `el`: a function that moves it on a frame, given the seconds in (null for a still frame), and gives its lean (right and up) and where the beams cross (0–1 from the bottom left). */
export declare function glyphMotion(el: HTMLElement, config: GlassGlyphConfig): (seconds: number | null) => { tilt: [number, number]; cross: [number, number] };

/** Starts glass in `el`'s canvas. Returns a function that stops it. */
export function glassGlyph(el: HTMLElement, config: GlassGlyphConfig): () => void;
