export interface PixelDriftConfig {
	/** The photo (same origin, or served for CORS). */
	src: string;
	/** What the photo's black becomes, and its white. Null for the photo's own colours. Default near-black and teal. */
	colors?: [string, string] | null;
	/** The biggest blocks across the width, 2–40. Default 8. */
	blocks?: number;
	/** How many times a block can split before the picture is sharp, 1–6. Default 3. */
	splits?: number;
	/** How much of the picture is broken at once, 0–1. Default 0.45. */
	amount?: number;
	/** How far a broken block slides, a share of the width; 0 for none. Default 0.05. */
	slide?: number;
	/** How much the blocks flicker, 0–1. Default 0.3. */
	flicker?: number;
	/** Seconds until it repeats exactly. Default 16. */
	loop?: number;
	/** Which patches break, so two canvases differ. Default 0. */
	seed?: number;
	/** Plays it faster or slower; 0 for one still frame. Default 1. */
	speed?: number;
	/** An area dimmed for copy: centre (0–1 from the top left), radius (share of the height), depth (0–1). */
	quiet?: { x?: number; y?: number; radius?: number; depth?: number } | null;
}

/** The settings' defaults. */
export const DRIFT_DEFAULTS: {
	colors: [string, string] | null;
	blocks: number;
	splits: number;
	amount: number;
	slide: number;
	flicker: number;
	loop: number;
	seed: number;
	speed: number;
};

/** The sizes of the blocks, biggest first, each half the one before, as shares of the canvas's width. */
export function blockSizes(config?: Partial<PixelDriftConfig>): number[];

/** How broken the picture is at a place (in widths from the top left) and a time: 0 sharp, 1 in the biggest blocks. */
export function brokenAt(config: Partial<PixelDriftConfig>, x: number, y: number, t: number): number;

/** A CSS `background` that stands in before the shader starts and without WebGPU: the photo. */
export function driftStill(config: Pick<PixelDriftConfig, 'src'>): string;

/** Starts the drift on an element (its first canvas). Returns a function that stops it. */
export function pixelDrift(el: HTMLElement, config: PixelDriftConfig): () => void;
