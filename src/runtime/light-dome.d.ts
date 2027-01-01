import type { PaletteName } from './palettes.js';

export interface LightDomeConfig {
	/** Two CSS hex colours: the cool lights, and the warm ones and the glow on the ground. Default ice and peach. */
	colors?: string[];
	/** A shared palette by name (PALETTES; any case), when there are no `colors`: its first and last. */
	palette?: PaletteName | (string & {});
	/** The sky. Default '#0a1738'. */
	background?: string;
	/** Lights on the whole dome, both sides. Default 3600. */
	lights?: number;
	/** The nearest lights' width in CSS px. Default 1.7. */
	size?: number;
	/** The dome's radius, a share of the canvas's height (never wider than `spread` of its width). Default 0.72. */
	radius?: number;
	/** The most of the canvas's width that radius may be: over 0.5 the rim runs off the sides. Default 0.86. */
	spread?: number;
	/** How far down the canvas the dome stands, 0 the top and 1 the foot of it: over 1 no ground shows. Default 1.02. */
	ground?: number;
	/** How far above the ground the eye is, in degrees. Default 8. */
	tilt?: number;
	/** How bright the glow on the ground is, 0–1. Default 0.75. */
	horizon?: number;
	/** How much the lights twinkle, 0–1. Default 0.6. */
	twinkle?: number;
	/** How many stars are in the sky, 0–1. Default 0.5. */
	stars?: number;
	/** Seconds for a whole turn, when it repeats exactly. Default 60. */
	loop?: number;
	/** Which lights are warm and how they twinkle, so two canvases differ. Default 0. */
	seed?: number;
	/** Plays it faster or slower; 0 for one still frame. Default 1. */
	speed?: number;
	/** An area dimmed for copy: centre (0–1 from the top left), radius (share of the height), depth (0–1). */
	quiet?: { x?: number; y?: number; radius?: number; depth?: number } | null;
}

/** The settings' defaults. */
export const DOME_DEFAULTS: {
	background: string;
	lights: number;
	size: number;
	radius: number;
	spread: number;
	ground: number;
	tilt: number;
	horizon: number;
	twinkle: number;
	stars: number;
	loop: number;
	seed: number;
	speed: number;
};

/** The lights' two colours: cool and warm. */
export function domeColors(config: LightDomeConfig): [string, string];

/** Where the lights are, four numbers each: the angle round the dome, the height 0–1, and two chances. */
export function domeLights(count: number, seed?: number): Float32Array;

/** The dome on a canvas of that shape: its radius, and how far under the middle it stands, in heights. */
export function domeIn(config: LightDomeConfig, aspect: number): { r: number; y: number };

/** A CSS `background` that stands in before the shader starts and without WebGPU: the rim's arc and the glow on the ground. */
export function domeStill(config: LightDomeConfig, aspect?: number): string;

/** Lights the dome in an element (its first canvas). Returns a function that stops it. */
export function lightDome(el: HTMLElement, config: LightDomeConfig): () => void;
