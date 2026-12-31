import type { Rgb } from './color.js';
import type { PaletteName } from './palettes.js';
import type { Mask, ShapeSource } from './shape.js';

export interface ParticleLogoConfig {
	/** A word (or a character, an emoji) to draw in particles. */
	text?: string;
	/** Its CSS font, without the size. Default: the page's, bold. */
	font?: string;
	/** An image (an SVG logo, a PNG) to draw in particles instead. */
	src?: string;
	/** Where the shape sits, each 0–1 from the top left. Default the middle. */
	area?: { x: number; y: number; width: number; height: number };
	/** The dots' two colours, then the two blooms'. Default white, ice blue, deep teal, midnight blue. */
	colors?: string[];
	/** A shared palette by name (`PALETTES`, any case), when there are no `colors`. */
	palette?: PaletteName | (string & {});
	/** The ground. Default `#030305`. */
	background?: string;
	/** How many particles (half on phones). Default 16000. */
	count?: number;
	/** A particle's size, CSS px. Default 2.2. */
	size?: number;
	/** How strongly they scatter round the pointer; 0 for not at all. Default 1. */
	swarm?: number;
	/** How far the mark tilts towards the pointer. Default 1. */
	tilt?: number;
	/** How far red and blue part, CSS px; 0 for none. Default 1.5. */
	aberration?: number;
}

/** The settings, filled with the defaults (`count` halved on phones). */
export function particleSettings(config: ParticleLogoConfig): { colors: string[]; background: string; count: number; size: number; swarm: number; tilt: number; aberration: number };

/** The dots' two colours and the blooms' two as channels, those not given filled in. */
export function particleColors(colors: string[]): { dotA: Rgb; dotB: Rgb; bloomA: Rgb; bloomB: Rgb };

/** The shape the particles form, for `drawShape`. */
export function particleShape(config: ParticleLogoConfig): ShapeSource;

/** `count` particles scattered over the drawn shape: four numbers each, x and y (0–1, y up), a seed, and 0. */
export function particleHomes(mask: Mask, count: number): Float32Array;

/** How the pointer moves the mark, eased frame by frame. */
export interface ParticleMotion {
	/** Where the swarm is, 0–1, y up. */
	ptr: [number, number];
	/** How strong it is, 0–1. */
	active: number;
	/** How far the mark leans, across and up. */
	tilt: [number, number];
	/** Moves it on a frame, `t` seconds in, with the pointer over the element (or null). */
	step(t: number, p: { x: number; y: number; inside: boolean } | null): void;
}

/** A mark at rest; `amount` is how far it leans (1 as designed). */
export function particleMotion(amount: number): ParticleMotion;

/** Starts a particle logo in `el`'s canvas. Returns a function that stops it. */
export function particleLogo(el: HTMLElement, config: ParticleLogoConfig): () => void;
