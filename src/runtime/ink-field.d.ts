import type { PaletteName } from './palettes.js';
import type { AudioSource } from './audio.js';

export interface InkFieldConfig {
	/** One of the shared palettes (`PALETTES`, any case). Default `'Lumetri'`. */
	palette?: PaletteName | (string & {});
	/** Three colours as CSS hex, in place of the palette's (fewer are looped). Default the palette's. */
	colors?: string[];
	/** A glint colour, in place of the palette's (unused by the ink look). Default the palette's. */
	glint?: string;
	/** The pointer stirs the ink and the lamp follows it, on devices that hover. Default true. */
	interactive?: boolean;
	/** A press drops ink that blooms open (not on links, buttons or fields). Off by default: on a page-wide field, stray clicks would splash. Default false. */
	drops?: boolean;
	/** Where the lamp rests when the pointer is away, 0–1 from the top left. Default `{ x: 0.14, y: 0.14 }`. */
	lamp?: { x?: number; y?: number };
	/** Hold one frame of settled ink and never animate, as with reduced motion: for a field behind body copy. Default false. */
	still?: boolean;
	/** Share of the pixel ratio drawn at. Default 0.5. */
	scale?: number;
	/** Follow the sound playing: `'page'` for whatever plays, or a CSS selector for an `<audio>`/`<video>` or a player's container (a WaveformPlayer). Kicks stir the ink and it brightens with the beat; while nothing plays it keeps its own motion. Default none. */
	audio?: AudioSource;
}

/** The settings an ink field runs with: three colours (the palette's, or those given over it), a glint, the lamp's rest (0–1 from the top left) and the rest, defaults filled in. */
export function inkFieldSettings(config?: InkFieldConfig): {
	colors: string[];
	glint: string;
	lamp: { x: number; y: number };
	interactive: boolean;
	drops: boolean;
	still: boolean;
	scale: number;
};

/** The CSS `background` that stands in without a float render target: the colours as still pools of light on the water's colour. */
export function inkFallback(colors: string[]): string;

/** The settings of a config, saying so in the console when it names a palette there is not. */
export function checkedSettings(config: InkFieldConfig): ReturnType<typeof inkFieldSettings>;

/** Three colours from a list (at least one), looped where it has fewer. */
export function three(colors: string[]): string[];

/** Steps run ahead for the still frame. */
export const STILL_FRAMES: number;

/** The clock the still frame is drawn at, seconds. */
export const STILL_TIME: number;

/** How long to wait for a resize to stop before the sim is rebuilt, ms. */
export const RESIZE_WAIT: number;

/** What moves an ink field, frame by frame: the pointer, eased, pushing the ink; the lamp trailing it; the sound's kicks; and the colours, easing to new ones. */
export function inkFieldMotion(
	el: HTMLElement,
	config: InkFieldConfig,
	settings: ReturnType<typeof inkFieldSettings>,
): {
	/** What the display draws now: three colours (nine channels, 0–1), the lamp (0–1, y up), the clock (seconds) and how much brighter the sound makes the ink. */
	state: { colours: Float32Array; lamp: { x: number; y: number }; clock: number; gain: number };
	/** Starts following the sound, if there is one to follow; returns what stops it. */
	listen(): () => void;
	/** Moves it all on and pushes the ink; returns the step the sim is to take, seconds. */
	frame(sim: { stir(x: number, y: number, dx: number, dy: number, dt: number): void; kick(strength: number): void }, now: number, frameDt: number): number;
	/** Heads for three new colours, or takes them at once. */
	recolour(colors: string[], atOnce: boolean): void;
};

/** Starts an ink field in `el`'s canvas. Returns a function that stops it. */
export function inkField(el: HTMLElement, config: InkFieldConfig): () => void;
