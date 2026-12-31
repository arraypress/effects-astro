import type { PaletteName } from './palettes.js';
import type { Rgb } from './color.js';

/** The six shader backgrounds. */
export type ShaderBackgroundName = 'mesh-gradient' | 'grain-gradient' | 'silk' | 'band-lens' | 'grid' | 'waves';

export interface ShaderBackgroundConfig {
	/** Which shader background. */
	effect: ShaderBackgroundName;
	/** Up to four colours (hex or `rgb()`); those missing come from `--color-accent` where it sits: the accent, the accent towards `--color-bg`, its hue turned 30° towards yellow and lifted, its hue turned 45° away from yellow (in Oklab). Only mesh-gradient, grain-gradient and silk use the fourth. Default all four from the accent. */
	colors?: string[];
	/** A shared palette by name (`PALETTES`, any case), when there are no `colors`. */
	palette?: PaletteName | (string & {});
	/** How fast it moves, 0–4. Default 1. */
	speed?: number;
	/** How strong it is (brightness and contrast, not opacity), 0–2. Default 1. */
	intensity?: number;
	/** One frame, never the loop: for a shader background that is wallpaper. Default false. */
	static?: boolean;
	/** With `static`, the moment drawn, in seconds. Default 12. */
	frame?: number;
	/** Lean towards the pointer, on devices that hover. Default false. */
	interactive?: boolean;
	/** Run only while near the screen (true, or a CSS length; default `200px`), handled by `mount`. Default false. */
	lazy?: boolean | string;
}

/** Every shader background's fragment shader, by name. */
export const SHADER_BACKGROUNDS: Record<ShaderBackgroundName, string>;

/** Reads `#rgb`, `#rrggbb` or `rgb()`/`rgba()`; null for anything else. */
export function readColor(value: string): Rgb | null;

/** The four colours: those given (unreadable ones skipped), the rest derived from the accent and background tokens. */
export function shaderBackgroundPalette(from: { accent?: string; background?: string; colors?: string[] }): [Rgb, Rgb, Rgb, Rgb];

/** Speed (0–4, default 1), intensity (0–2, default 1) and the still frame (default 12), read and clamped. */
export function shaderBackgroundSettings(config: Partial<ShaderBackgroundConfig>): { speed: number; intensity: number; frame: number };

/** The CSS `background` that stands in without WebGL: soft pools of the first and third colours. */
export function shaderBackgroundFallback(palette: Rgb[]): string;

/** The four colours now: the accent and background tokens as the element sees them, under the `colors` or `palette` given. */
export function livePalette(el: HTMLElement, config: { colors?: string[]; palette?: string }): [Rgb, Rgb, Rgb, Rgb];

/** How a shader background leans towards the pointer: call it once a frame for where the smoothed pointer is (0–1 from the bottom left) and how present it is (0–1). */
export function backgroundPointer(el: HTMLElement, interactive: boolean): (still: boolean) => { mouse: [number, number]; pointer: number };

/** Starts a shader background in `el`'s canvas. Returns a function that stops it. */
export function shaderBackground(el: HTMLElement, config: ShaderBackgroundConfig): () => void;
