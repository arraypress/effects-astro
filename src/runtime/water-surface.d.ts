/** The light and the water's colours, a look's or overridden. */
export interface WaterLook {
	/** The water's colour in the troughs. */
	deep: string;
	/** The colour light takes scattering through thin crests. */
	scatter: string;
	/** The sky low down (the brightest part reflected on the waves' backs). */
	horizon: string;
	/** The sky high up. */
	zenith: string;
	/** The sun's (or the moon's) light. */
	sun: string;
	/** How bright the sun is. */
	power: number;
	/** The sun's height, degrees. */
	height: number;
	/** The filmic exposure. */
	exposure: number;
}

export type WaterLookName = 'dusk' | 'teal' | 'night' | 'golden' | 'ink';

export interface WaterSurfaceConfig {
	/** The light and the water. Default 'dusk'. */
	look?: WaterLookName;
	/** Overrides for the look's colours and light. */
	colors?: Partial<WaterLook>;
	/** The sea state: 0.5 a calm ripple, 1 a breeze, 1.6 choppy. Default 1.15. */
	waves?: number;
	/** Where the waves run, degrees: 180 towards the camera (crests across the frame), 90 across. Default 180. */
	wind?: number;
	/** How far the camera looks down, degrees (18–40). Default 21. */
	pitch?: number;
	/** Where the sun is, degrees left (−) or right (+) of straight ahead. Default −20. */
	sun?: number;
	/** Where the sharp band is, 0 the top of the frame to 1 the bottom. Default 0.5. */
	focus?: number;
	/** How shallow the focus is: 0 all sharp, 1 the reference's, 2 very soft. Default 1. */
	aperture?: number;
	/** How many tiny glints flash on the crests in focus. Default 1. */
	sparkle?: number;
	/** How fast the waves travel against a ripple tank's (0.45): lower reads as larger, slower water. */
	pace?: number;
	/** How much foam breaking crests leave: 0 none, 1 the default, 2 a rough day. */
	foam?: number;
	/** How strong the ring of ripples spreading from a point is; 0 for none. Default 1. */
	rings?: number;
	/** The seconds after which the water repeats exactly. Default 30. */
	loop?: number;
	/** Plays the clock faster or slower; 0 for one still frame. Default 1. */
	speed?: number;
	/** Fine grain; 0 for none. Default 0.022. */
	grain?: number;
	/** Picks the waves (and where the loop starts). Default 0. */
	seed?: number;
	/** An area dimmed behind copy. */
	quiet?: { x?: number; y?: number; radius?: number; depth?: number } | null;
}

/** The looks. */
export declare const WATER_LOOKS: Record<WaterLookName, WaterLook>;
/** The settings' defaults. */
export declare const WATER_DEFAULTS: Required<Omit<WaterSurfaceConfig, 'colors' | 'quiet' | 'rings'>>;
/** The most waves the shader sums. */
export declare const MAX_WAVES: number;
/** How many of the longest waves also lift the surface. */
export declare const GEOMETRY_WAVES: number;
/** The camera's height above the water, metres. */
export declare const WATER_EYE: number;
/** The camera's vertical field of view, degrees. */
export declare const WATER_FOV: number;
/** How far a ripple is dragged along the slope of the waves under it, metres a unit of slope. */
export declare const WATER_DRAG: number;
/** The settings filled with the defaults, and the look with its overrides. */
export declare function waterSettings(config?: WaterSurfaceConfig): Required<Omit<WaterSurfaceConfig, 'colors' | 'quiet' | 'rings'>> &
	WaterSurfaceConfig & { lookColors: WaterLook };
/** The waves, longest first: direction (unit), wavenumber, amplitude (metres), the crest's shape (0 a rounded mound, 1 a ripple's peak), angular frequency and phase. */
export declare function waterWaves(
	config?: WaterSurfaceConfig,
	count?: number,
): { dir: [number, number]; k: number; amp: number; peaked: number; omega: number; phase: number }[];
/** The surface's height at a point (metres across, and out from the camera) and a time (seconds), metres. */
export declare function waterHeight(config: WaterSurfaceConfig, x: number, z: number, t: number): number;
/** The ring of ripples: where it starts on the water, how fast it spreads and how high. */
export declare function ringOf(o: ReturnType<typeof waterSettings>): { x: number; z: number; omega: number; amp: number };
/** The glints the lens draws as discs: their cell (a share of the height), a glint's lives and the sparkle's changes in a loop (whole), and the fine waves' slope variance. */
export declare function glintGrid(o: ReturnType<typeof waterSettings>): { cell: number; lives: number; ticks: number; rough: number };
/** How wide the lens draws a point of light on the water at a height up the frame (0 the top to 1 the bottom): its disc's radius, a share of the height. */
export declare function discRadius(o: ReturnType<typeof waterSettings>, y: number): number;
/** Where the sharp band is: metres along the ray at that height up the frame. */
export declare function focusDistance(o: ReturnType<typeof waterSettings>): number;
/** The sun's direction: a unit vector (x right, y up, z out). */
export declare function sunDirection(o: ReturnType<typeof waterSettings>): [number, number, number];
/** A CSS `background` that stands for the water before it starts. */
export declare function waterStill(config?: WaterSurfaceConfig): string;
/** The same still as an inline SVG, closer to the live frame: ripples lit from the sun's side. `id` is unique on the page, for its filters. */
export declare function waterStillSvg(config?: WaterSurfaceConfig, id?: string): string;
/** The water's clock at a moment: seconds, at its speed. */
export declare function waterTime(config: WaterSurfaceConfig, elapsedMs: number): number;
/** The budget the water is drawn with here (the full one, or a phone's): waves, layers of glints, steps down to the surface, and the most pixels per CSS pixel. */
export declare function waterQuality(): { waves: number; discs: number; march: number; ratio: number };
/** Where the clock starts in the loop (seconds), so two cards on the same settings differ. */
export declare function waterOffset(o: ReturnType<typeof waterSettings>): number;
/** A CSS hex colour as light (linear), 0–1 a channel. */
export declare function waterLight(color: string): number[];
/** Starts the water on an element (its first canvas is drawn into). Returns a function that stops it. */
export declare function waterSurface(el: HTMLElement, config?: WaterSurfaceConfig): () => void;

/** Each wave's phase at a moment in the loop, wrapped to a turn, written into every other slot of `out`: worked out once a frame for the shader. */
export declare function wavePhases(waves: { omega: number; phase: number }[], time: number, loop: number, out?: Float32Array): Float32Array;
