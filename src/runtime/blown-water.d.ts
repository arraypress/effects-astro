/** The edges that carry water. */
export type WaterEdges = 'both' | 'top' | 'bottom';

export interface BlownWaterConfig {
	/** The water, a CSS hex colour. Default '#ff4fcb'. */
	color?: string;
	/** The ground, painted everywhere. Default '#000000'. */
	background?: string;
	/** The glint's colour; false for none. Default '#ffffff'. */
	glint?: string | false;
	/** The edges that carry water. Default 'both'. */
	edges?: WaterEdges;
	/** How much water, 0–1: bulges, splashes and the drops' size. Default 0.55. */
	flow?: number;
	/** How hard it blows, 0–1. Default 0.22. */
	wind?: number;
	/** The furthest the water comes from its edge, a share of the height, 0.08–0.45. Default 0.23. */
	reach?: number;
	/** The size of everything: drops, pools and glint. Default 1. */
	scale?: number;
	/** Where the light stands, degrees: 0 from the right, 90 from above. Default 45. */
	light?: number;
	/** Blows right to left. Default false. */
	flip?: boolean;
	/** Which water, so two canvases differ. Default 0. */
	seed?: number;
	/** Plays it faster or slower; 0 for one still frame. Default 1. */
	speed?: number;
}

/** A drop: its edge (0 top, 1 bottom), its head (`x` from the left, `d` from its edge), its speed, radius and tail. */
export interface Drop {
	edge: number;
	x: number;
	d: number;
	vx: number;
	vd: number;
	r: number;
	show: number;
	birth: number;
	limit: number;
	phase: number;
	fly: number;
	bead: number;
	dry: number;
	eaten: boolean;
	dead: boolean;
	len: number;
	laid: number;
	path: number[];
}

/** The water on one edge: its height at each column, and the bulges growing on it. */
export interface Pool {
	edge: number;
	h: Float32Array;
	bulges: { x: number; amp: number; sigma: number; age: number; ripe: number; r: number }[];
	leak: number;
	splash: number;
}

export interface Water {
	/** The frame's width and height, in the simulation's units (`WATER_HEIGHT` high at scale 1). */
	width: number;
	height: number;
	drops: Drop[];
	pools: Pool[];
	/** Moves the water on by some seconds. */
	step(dt: number): void;
}

/** The settings' defaults. */
export declare const WATER_DEFAULTS: {
	color: string;
	background: string;
	glint: string | false;
	edges: WaterEdges;
	flow: number;
	wind: number;
	reach: number;
	scale: number;
	light: number;
	flip: boolean;
	seed: number;
};
/** The frame's height in the simulation's units at scale 1. */
export declare const WATER_HEIGHT: number;
/** The most drops at once. */
export declare const WATER_DROPS: number;

/** What the shaders are told, whichever GPU API draws: the mesh's floats a corner, the field's scale and threshold, the fillet and the glint. */
export declare const WATER_DRAWING: {
	floats: number;
	fieldScale: number;
	threshold: number;
	fillet: number;
	glintWidth: number;
	glintInset: number;
	glintSoft: number;
	glintSpread: number;
};
/** The settings, filled with the defaults and held to their ranges. */
export declare function waterSettings(config: BlownWaterConfig): typeof WATER_DEFAULTS & { speed: number };

/** Makes the water for a frame of a shape (width over height), already running. */
export declare function createWater(config: BlownWaterConfig, aspect: number): Water;

/** A drop's body as slices from its head to its tail's tip: the place, the way it runs and its half width. */
export declare function bodyOf(drop: Drop, slices: number, each: (x: number, d: number, dx: number, dd: number, w: number, i: number) => void): void;

/** Writes the water's triangles (five floats a corner) and gives how many corners there are. */
export declare function waterMesh(water: Water, room: (size: number) => Float32Array, fine?: number): number;

/** A CSS `background` that stands in before the shader starts and without WebGL: the pools, a flat band along each edge. */
export declare function blownStill(config: BlownWaterConfig): string;

/** The first frame as SVG, for under the canvas: the pools and the bigger drops as flat shapes. */
export declare function blownStillSvg(config: BlownWaterConfig, aspect: number, most?: number): string;

/** Starts the water on an element (its first canvas). Returns a function that stops it. */
export declare function blownWater(el: HTMLElement, config: BlownWaterConfig): () => void;
