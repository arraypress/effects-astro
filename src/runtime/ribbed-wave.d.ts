import type { PaletteName } from './palettes.js';

/** Parallel ridges bent in a wave, or a fan of ridges round a point. */
export type RibMode = 'wave' | 'fan';
/** Each ridge's section: a half cylinder, or a fin. */
export type RibProfile = 'round' | 'fin';

export interface RibbedWaveConfig {
	/** Three CSS hex colours, from shade to light: deep, mid and hot. Default copper. */
	colors?: string[];
	/** A shared palette by name (`PALETTES`, any case), when there are no `colors`. */
	palette?: PaletteName | (string & {});
	/** The ground, the deepest shade. Default '#0a0605'. */
	background?: string;
	/** Parallel ridges bent in a wave, or a fan of ridges round a point. Default 'wave'. */
	mode?: RibMode;
	/** Each ridge's section: a half cylinder, or a fin (a long face rising, a short steep one falling back). Default 'round'. */
	profile?: RibProfile;
	/** Ridges across the height (`wave`), or round a whole turn (`fan`, made whole). Default 28. */
	ridges?: number;
	/** The ridges' direction in degrees (`wave`): 0 runs them across, 90 down. Default -30. */
	angle?: number;
	/** How far the wave bends them, a share of the height (`fan`: how much they ripple). Default 0.12. */
	amplitude?: number;
	/** Wave cycles along a ridge, a height's length of it (`fan`: ripples out per height). Default 1.1. */
	waves?: number;
	/** How far a fan's ridges curl as they go out, turns per height; 0 for straight spokes. Default 1.4. */
	twist?: number;
	/** A fan's centre, 0–1 from the top left; outside the canvas is fine. Default [1.1, 1.05]. */
	centre?: [number, number];
	/** Where the light comes from, in degrees: 0 from the right, 90 from below. Default -50. */
	light?: number;
	/** How high the light stands, 0–1: low rakes across the ridges, high lights them flat. Default 0.4. */
	height?: number;
	/** The glint on the crests, 0–1. Default 0.7. */
	gloss?: number;
	/** How dark the grooves are, 0–1. Default 0.65. */
	depth?: number;
	/** How fast the wave travels, cycles a second. Default 0.06. */
	rate?: number;
	/** Fine grain over all of it; 0 for none. Default 0.035. */
	grain?: number;
	/** Where the wave starts, so two canvases differ. Default 0. */
	seed?: number;
	/** Plays every clock faster or slower; 0 for one still frame. Default 1. */
	speed?: number;
	/** An area dimmed for copy: centre (0–1 from the top left), radius (share of the height), depth (0–1). */
	quiet?: { x?: number; y?: number; radius?: number; depth?: number } | null;
}

/** The modes and profiles, in the order the shader numbers them. */
export declare const RIB_MODES: readonly ['wave', 'fan'];
export declare const RIB_PROFILES: readonly ['round', 'fin'];

/** The settings' defaults, shared by the shader and the JS twin. */
export declare const RIB_DEFAULTS: {
	background: string;
	mode: RibMode;
	profile: RibProfile;
	ridges: number;
	angle: number;
	amplitude: number;
	waves: number;
	twist: number;
	centre: [number, number];
	light: number;
	height: number;
	gloss: number;
	depth: number;
	rate: number;
	grain: number;
	seed: number;
};

/** How far the second wave's ridges lean across. */
export declare const RIB_CROSS: number;

/** The settings, filled with the defaults, with the mode's and profile's numbers and a fan's whole count. */
export declare function ribSettings(config: RibbedWaveConfig): typeof RIB_DEFAULTS & { modeIndex: number; profileIndex: number; count: number; speed: number };

/** The ridge coordinate at a point (heights from the middle, y down) and its gradient: a ridge runs between each whole number. */
export declare function ridgeAt(config: RibbedWaveConfig, x: number, y: number, aspect: number, time?: number): { u: number; gx: number; gy: number };

/** Where the light comes from at a time: a unit vector (x right, y down, z toward the viewer). */
export declare function lightAt(config: RibbedWaveConfig, time?: number): [number, number, number];

/** The ridges' three colours as the shader takes them: deep, mid and hot. */
export declare function ribColors(config: RibbedWaveConfig): [string, string, string];

/** A CSS `background` that stands in before the shader starts and without WebGL: the ridges as stripes over a pool of light. */
export declare function ribbedStill(config: RibbedWaveConfig): string;

/** Starts the ribs on an element (its first canvas). Returns a function that stops it. */
export declare function ribbedWave(el: HTMLElement, config: RibbedWaveConfig): () => void;
