/** What moves: the part of the photo whose colour is strong, or all of it. */
export type GlitchArea = 'colour' | 'all';

export interface PhotoGlitchConfig {
	/** The photo (same origin, or served for CORS). */
	src: string;
	/** What moves: the part of the photo whose colour is strong (a pixel-sorted band across a grey portrait), or all of it. Default 'colour'. */
	area?: GlitchArea;
	/** How hard it glitches, 0–2. Default 1. */
	amount?: number;
	/** How far a row is thrown sideways, a share of the width. Default 0.09. */
	tear?: number;
	/** How far rows swell into flat streaks, 0–1; 0 for none. Default 0.7. */
	streak?: number;
	/** How far the colours part, a share of the width; 0 for none. Default 0.012. */
	split?: number;
	/** How many blocks show the wrong part of the picture, 0–1; 0 for none. Default 0.5. */
	blocks?: number;
	/** How far the signal drops out each cycle: 0 never, 1 all the way. Default 1. */
	fade?: number;
	/** Scan lines over the broken part, 0–1; 0 for none. Default 0.35. */
	scan?: number;
	/** Seconds one cycle takes (holding, breaking up, gone, coming back). Default 9. */
	loop?: number;
	/** Glitch frames a second. Default 12. */
	ticks?: number;
	/** Where the cycle starts and which rows break, so two cards differ. Default 0. */
	seed?: number;
	/** Plays it faster or slower; 0 for the photo as it is. Default 1. */
	speed?: number;
	/** An area dimmed a little for copy: centre (0–1 from the top left), radius (share of the height), depth (0–1). */
	quiet?: { x?: number; y?: number; radius?: number; depth?: number } | null;
}

/** The settings' defaults, shared by the shader and the JS twin. */
export declare const GLITCH_DEFAULTS: Required<Omit<PhotoGlitchConfig, 'src' | 'speed' | 'quiet'>>;

/** The settings, filled with the defaults. */
export declare function glitchSettings(config: Partial<PhotoGlitchConfig>): typeof GLITCH_DEFAULTS & Partial<PhotoGlitchConfig> & { speed: number };

/** The cycle's moments, as shares of it: when it starts to break up, is gone, starts to return, and is whole again. */
export declare const SIGNAL: { breaks: number; gone: number; returns: number; back: number };

/** How strong a colour has to be to count as broken: nothing below `from`, all of it from `to` (max − min of RGB). */
export declare const CHROMA: { from: number; to: number };

/** How hard the signal glitches at a moment of its cycle (0–1 of it), before `amount`: 0–1. */
export declare function burstAt(p: number): number;

/**
 * Where the signal is in its cycle at a time: the moment (0–1), how much of the broken part is there (1 whole,
 * `1 - fade` when gone), how hard it glitches (with `amount`), and how far down the frame the returning line is (0–1;
 * below 0 before it starts, above 1 once it has left).
 */
export declare function signalAt(config: Partial<PhotoGlitchConfig>, t: number): { phase: number; presence: number; burst: number; sweep: number };

/** How much a colour (RGB, 0–1) counts as part of the broken area: nothing for a grey, all of it for a strong colour. */
export declare function areaOf(r: number, g: number, b: number): number;

/** A CSS `background` that stands in before the shader starts and without WebGL: the photo, covering. */
export declare function photoGlitchStill(config: Pick<PhotoGlitchConfig, 'src'>): string;

/** Starts the signal on an element (its first canvas). Returns a function that stops it. */
export declare function photoGlitch(el: HTMLElement, config: PhotoGlitchConfig): () => void;
