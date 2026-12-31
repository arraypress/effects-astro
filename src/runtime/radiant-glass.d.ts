import type { PaletteName } from './palettes.js';

export interface RadiantGlassConfig {
	/** The lights' colours, the last the hot colour where they gather. Default amber, blue, white. */
	colors?: string[];
	/** A shared palette by name (`PALETTES`, any case), when there are no `colors`. Its colours light the glass; its glint is the hot colour. */
	palette?: PaletteName | (string & {});
	/** The ground. Default `#060818`. */
	background?: string;
	/** The tiles: four in a plus, three on a slant, or one large. Default `cross`. */
	layout?: 'cross' | 'diagonal' | 'single';
	/** Each tile's shape: a rounded square on its corner, square on, or round. Default `diamond`. */
	shape?: 'diamond' | 'square' | 'circle';
	/** Which side the cluster sits on, leaving the other for the copy. Default `left`. */
	side?: 'left' | 'right';
	/** The cluster's size; 1 fills the height. Default 1. */
	size?: number;
	/** How blurred the light through the glass is; 0 for clear. Default 1. */
	frost?: number;
	/** How strong the halo round each tile is; 0 for none. Default 1. */
	glow?: number;
	/** How bright the rim line is; 0 for none. Default 1. */
	rim?: number;
	/** How fast the lights drift. Default 1. */
	speed?: number;
}

/** Where the lights' clock starts, seconds: they sit well there, and a still frame stays there. */
export const RADIANT_START: number;

/** The settings as the shader takes them, filled with the defaults: four tiles (x, y, size), their count, and `flip` (-1 with the cluster on the right). */
export function radiantSettings(config: RadiantGlassConfig): {
	ground: string;
	tiles: number[][];
	count: number;
	flip: number;
	angle: number;
	round: number;
	frost: number;
	glow: number;
	rim: number;
	size: number;
	speed: number;
};

/** The effect's colours, the hot one last. */
export function radiantColors(config: RadiantGlassConfig): string[];

/** The lights (four, repeated to fill) and the hot colour in Oklab, from the colours, the hot one last. */
export function radiantLights(list: string[]): { lights: number[][]; hot: number[] };

/** Where the cluster sits in a frame: its middle (centred, in heights) and its size. */
export function radiantPlace(o: { size: number; flip: number }, aspect: number): { center: [number, number]; unit: number };

/** How far the lights have shifted with the pointer: call it once a frame (x right, y up). */
export function radiantPointer(el: HTMLElement): (still: boolean) => [number, number];

/** Starts radiant glass in `el`'s canvas. Returns a function that stops it. */
export function radiantGlass(el: HTMLElement, config: RadiantGlassConfig): () => void;
