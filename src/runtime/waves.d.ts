import type { PaletteName } from './palettes.js';
import type { AudioSource } from './audio.js';

export interface SignalLinesConfig {
	/** One colour for every line. Default: the `colors` gradient. */
	color?: string;
	/** Colours the lines run through from left to right, blended in Oklab. Default sea-glass, ice and pale gold. */
	colors?: string[];
	/** A shared palette by name (`PALETTES`, any case), when there are no `colors` or `color`. */
	palette?: PaletteName | (string & {});
	/** The pulses' colour. Default `#fafafa`. */
	pulse?: string;
	/** How many lines, 2–12. Default 7. */
	lines?: number;
	/** How tall the waves are. Default 1. */
	amplitude?: number;
	/** How fast they move. Default 1. */
	speed?: number;
	/** How often pulses run; 0 for none. Default 1. */
	pulses?: number;
	/** How much light the lines and pulses give off, 0–2. Default 1. */
	glow?: number;
	/** Film grain in the light, 0–1. Default 0.5. */
	grain?: number;
	/** How far out of focus the back lines are, and how much their colours fringe; 0 for all sharp. Default 1. */
	depth?: number;
	/** How far the lines part round the pointer and how much it lights them; 0 for not at all. Default 1. */
	bend?: number;
	/** Follow the sound playing: `'page'` for whatever plays, or a CSS selector for an `<audio>`/`<video>` or a player's container (a WaveformPlayer). The lines carry its waveform, as tall as it is loud, and kicks send pulses; while nothing plays they keep their own motion. Default none. */
	audio?: AudioSource;
	/** An area where the light dims (behind a headline): centre x/y (0–1, from the top left), radius (a share of the height) and depth (0 none, 1 dark). Default none. */
	quiet?: { x?: number; y?: number; radius?: number; depth?: number } | null;
}

export interface WaveBarsConfig {
	/** One colour for every bar. Default: the `colors` gradient. */
	color?: string;
	/** Colours the bars run through from left to right, blended in Oklab. Default teal, ice and apricot. */
	colors?: string[];
	/** A shared palette by name (`PALETTES`, any case), when there are no `colors` or `color`. */
	palette?: PaletteName | (string & {});
	/** Space between bars, CSS px. Default 8. */
	step?: number;
	/** A bar's width, CSS px. Default 3. */
	bar?: number;
	/** The tallest bar, a share of the height either side of the middle. Default 0.34. */
	height?: number;
	/** Seconds between retunes. Default 2. */
	every?: number;
	/** The playhead sweeping across, lighting the bars it plays. Default true. */
	sweep?: boolean;
	/** Film grain in the light, 0–1. Default 0.4. */
	grain?: number;
	/** Peak marks over the bars that hold, then drop, as a meter's do. Default true. */
	peaks?: boolean;
	/** How much light the bars and playhead give off, 0–2. Default 1. */
	glow?: number;
	/** How much the bars under the pointer rise and light; 0 for not at all. Default 1. */
	scrub?: number;
	/** Follow the sound playing: `'page'` for whatever plays, or a CSS selector for an `<audio>`/`<video>` or a player's container (a WaveformPlayer). The bars show its spectrum (bass in the middle) and the playhead follows the track; while nothing plays they keep their own motion. Default none. */
	audio?: AudioSource;
	/** An area where the light dims (behind a headline): centre x/y (0–1, from the top left), radius (a share of the height) and depth (0 none, 1 dark). Default none. */
	quiet?: { x?: number; y?: number; radius?: number; depth?: number } | null;
}

/** SignalLines' settings when none are given, its colours aside. */
export declare const LINE_DEFAULTS: Readonly<Required<Pick<SignalLinesConfig, 'pulse' | 'lines' | 'amplitude' | 'speed' | 'pulses' | 'glow' | 'grain' | 'depth' | 'bend'>>>;
/** WaveBars' settings when none are given, its colours aside. */
export declare const BAR_DEFAULTS: Readonly<Required<Pick<WaveBarsConfig, 'step' | 'bar' | 'height' | 'every' | 'sweep' | 'grain' | 'peaks' | 'glow' | 'scrub'>>>;
/** Most pulses running at once. */
export declare const PULSES: number;
/** Texels across the colour gradient. */
export declare const GRADIENT: number;
/** Points across the sound's waveform. */
export declare const WAVE_POINTS: number;

/** A left-to-right gradient through some hex colours, mixed in Oklab: `GRADIENT` RGBA texels, sRGB bytes. */
export declare function gradient(colors: string[]): Uint8Array;

/** SignalLines' settings as they are drawn: the defaults in, each in its range. */
export interface LineSettings {
	/** The colours to start with, at least one. */
	colors: string[];
	/** The pulses' colour, linear light. */
	pulse: number[];
	/** How many lines, 2–12. */
	lines: number;
	/** How tall the waves are. */
	amplitude: number;
	/** How fast they move. */
	speed: number;
	/** How often pulses run. */
	pulses: number;
	/** How much light the lines and pulses give off, 0–2. */
	glow: number;
	/** How much of the light the grain moves. */
	grain: number;
	/** How far out of focus the back lines are. */
	depth: number;
	/** How far the lines part round the pointer. */
	bend: number;
}

/** Fills SignalLines' settings in. */
export declare function lineSettings(config: SignalLinesConfig): LineSettings;

/** WaveBars' settings as they are drawn: the defaults in, each in its range. */
export interface BarSettings {
	/** The colours to start with, at least one. */
	colors: string[];
	/** Space between bars, CSS px. */
	step: number;
	/** A bar's width, CSS px. */
	bar: number;
	/** The tallest bar, a share of the height either side of the middle. */
	height: number;
	/** Seconds between retunes. */
	every: number;
	/** Whether the playhead sweeps across. */
	sweep: boolean;
	/** How much of the light the grain moves. */
	grain: number;
	/** Whether the bars have peak marks. */
	peaks: boolean;
	/** How much light the bars and playhead give off, 0–2. */
	glow: number;
	/** How much the bars under the pointer rise and light. */
	scrub: number;
}

/** Fills WaveBars' settings in. */
export declare function barSettings(config: WaveBarsConfig): BarSettings;

/** The size of what is drawn on (CSS px), and whether it is one still frame. */
export interface Box {
	/** Its width, CSS px. */
	width: number;
	/** Its height, CSS px. */
	height: number;
	/** One still frame: nothing moves, and the pointer and the sound are not followed. */
	still: boolean;
}

/** What the lines' shader reads for one frame. */
export interface LineFrame {
	/** The lines' clock, seconds. */
	time: number;
	/** Where this frame's grain is taken from. */
	seed: number;
	/** The pointer: x, y (CSS px, from the bottom left) and presence 0–1. */
	pointer: [number, number, number];
	/** Each pulse, four numbers a pulse: its line, its head's x and its tail's length (CSS px), and its strength (0: none). */
	pulses: Float32Array;
	/** How far the lines follow the sound, 0–1. */
	live: number;
	/** How loud it is, 0–1. */
	level: number;
	/** Its waveform, `WAVE_POINTS` texels of four bytes, the first two the height's 16 bits; null while nothing plays. */
	wave: Uint8Array | null;
}

/** What moves in the signal lines: their clock, the pulses, the pointer and the sound (`source`: the `audio` setting). */
export declare function lineMotion(
	el: HTMLElement,
	settings: LineSettings,
	source?: AudioSource,
): {
	/** Starts following the sound (not for a still frame); returns what stops it. */
	listen(still: boolean): () => void;
	/** Moves everything on by `dt` seconds to the time `now` (ms). */
	read(box: Box, now: number, dt: number): LineFrame;
};

/** What the bars' shader reads for one frame. */
export interface BarFrame {
	/** Where this frame's grain is taken from. */
	seed: number;
	/** The pointer: x, y (CSS px, from the bottom left) and presence 0–1. */
	pointer: [number, number, number];
	/** The playhead, CSS px across; far off the left edge when it does not sweep. */
	play: number;
	/** Each bar, a texel of four bytes: its height's 16 bits, then its peak mark's. */
	bars: Uint8Array;
}

/** What moves in the wave bars: their heights and peak marks, the playhead, the pointer and the sound (`source`: the `audio` setting). */
export declare function barMotion(
	el: HTMLElement,
	settings: BarSettings,
	source?: AudioSource,
): {
	/** Starts following the sound (not for a still frame); returns what stops it. */
	listen(still: boolean): () => void;
	/** Fits the bars to a width (CSS px); gives how many there are. */
	resize(width: number): number;
	/** Moves everything on by `dt` seconds to the time `now` (ms). */
	read(box: Box, now: number, dt: number): BarFrame;
};

/** Starts signal lines in `el`'s canvas (WebGL; the canvas is removed without it). Returns a function that stops it. */
export function signalLines(el: HTMLElement, config: SignalLinesConfig): () => void;

/** Starts tuning wave bars in `el`'s canvas (WebGL; the canvas is removed without it). Returns a function that stops it. */
export function waveBars(el: HTMLElement, config: WaveBarsConfig): () => void;
