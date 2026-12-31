import type { Rgb } from './color.js';
import type { PaletteName } from './palettes.js';
import type { Mask } from './shape.js';

export interface VoxelLogoConfig {
	/** A character or word to build in cubes. */
	text?: string;
	/** Its CSS font, without the size. Default: the page's, bold. */
	font?: string;
	/** An image (an SVG logo) to build instead. */
	src?: string;
	/** Where the solid sits, each 0–1 from the top left. Default the right half. */
	area?: { x: number; y: number; width: number; height: number };
	/** The ink, then the paper. Default mint on near-black. */
	colors?: string[];
	/** A shared palette by name (`PALETTES`, any case), when there are no `colors`. */
	palette?: PaletteName | (string & {});
	/** How large the solid is in its area (1 just fits when face-on). Default 1.3. */
	size?: number;
	/** Cubes across the shape. Default 28. */
	cells?: number;
	/** Cubes deep. Default 4. */
	depth?: number;
	/** The dither's pixel size, CSS px; 0 for smooth shading. Default 2. */
	dither?: number;
	/** Tracking markers ringing the solid (try 6); 0 for none. Default 0. */
	markers?: number;
	/** How far it rocks and turns towards the pointer. Default 1. */
	rock?: number;
}

/** The settings, filled with the defaults. */
export interface VoxelLogoSettings {
	colors: string[];
	area: { x: number; y: number; width: number; height: number };
	size: number;
	cells: number;
	depth: number;
	dither: number;
	markers: number;
	rock: number;
}

/** Fills the settings with the defaults. */
export function voxelSettings(config: VoxelLogoConfig): VoxelLogoSettings;

/** The ink and the paper as channels, a paper not given filled in. */
export function voxelColors(colors: string[]): { ink: Rgb; paper: Rgb };

/** The shape at one pixel a cube, `cells` cubes square: a cube wherever a pixel is more than half covered. */
export function voxelMask(config: VoxelLogoConfig, cells: number): Promise<Mask>;

/** How the solid turns, eased frame by frame. */
export interface VoxelTurn {
	/** About the vertical axis, radians. */
	x: number;
	/** About the horizontal axis, radians. */
	y: number;
	/** Moves it on a frame, `t` seconds in, with the pointer over the element (or null). */
	step(t: number, p: { x: number; y: number; inside: boolean } | null): void;
}

/** A solid facing front, rocking slowly; `rock` is how far. */
export function voxelTurn(rock: number): VoxelTurn;

/** Crosshair markers on a ring round the solid, turning with it: `place` puts them there `t` seconds in, on a canvas `aspect` times as wide as it is tall. */
export function voxelMarkers(
	el: HTMLElement,
	settings: VoxelLogoSettings,
): { place: (t: number, turn: { x: number; y: number }, aspect: number) => void; destroy: () => void };

/** Starts a voxel logo in `el`'s canvas. Returns a function that stops it. */
export function voxelLogo(el: HTMLElement, config: VoxelLogoConfig): () => void;
