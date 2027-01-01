export interface LongShadowConfig {
	/** The shape: an image (an SVG logo, a PNG), solid where it is opaque. */
	mark: string;
	/** The ground's colour. Default a green. */
	background?: string;
	/** The shadow's. Default a darker green. */
	shadow?: string;
	/** The shape's; null when the shape is on the page already, over the canvas. Default white. */
	color?: string | null;
	/** The shape's square, a share of the canvas's shorter side. Default 0.6. */
	size?: number;
	/** An element inside (a CSS selector) whose box is the shape's square, instead of `size`. */
	box?: string;
	/** Where the shadow points when it starts, in degrees: 0 right, 90 straight down. Default 45. */
	angle?: number;
	/** How far it goes each way, in degrees. Default [20, 160]. */
	swing?: [number, number];
	/** How long the shadow is, in squares of the shape; 0 for off the canvas. Default 0. */
	length?: number;
	/** An element inside (a CSS selector) that is told the angle as it changes ("45°"). */
	readout?: string;
	/** Seconds there and back; it repeats exactly. Default 18. */
	loop?: number;
	/** Plays it faster or slower; 0 for one still frame. Default 1. */
	speed?: number;
}

/** The settings' defaults. */
export const SHADOW_DEFAULTS: {
	background: string;
	shadow: string;
	color: string | null;
	size: number;
	angle: number;
	swing: [number, number];
	length: number;
	loop: number;
	speed: number;
};

/** Where the shadow points at a time (seconds), in degrees: 0 right, 90 straight down. */
export function shadowAngleAt(config: Partial<LongShadowConfig>, t: number): number;

/** A CSS `background` that stands in before the shader starts and without WebGPU: the ground. */
export function shadowStill(config?: Partial<LongShadowConfig>): string;

/** Starts the shadow on an element (its first canvas). Returns a function that stops it. */
export function longShadow(el: HTMLElement, config: LongShadowConfig): () => void;
