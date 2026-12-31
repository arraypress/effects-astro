export interface LightProjectionConfig {
	/** The portrait (same origin, or served for CORS). */
	photo: string;
	/** Its depth map, the same size: nearer is brighter (any greyscale image). */
	depth: string;
	/** The shape projected: an image (an SVG logo, a PNG), drawn where it is opaque. */
	mark: string;
	/** The light's colour. Default '#39ff88'. */
	color?: string;
	/** Shapes across the width. Default 7. */
	tiles?: number;
	/** A shape's share of its cell, 0–1. Default 0.56. */
	size?: number;
	/** How far the grid wraps round the face, 0–1. Default 0.5. */
	bend?: number;
	/** Where the person starts in the depth map, 0–1: nearer than this takes the light. Default 0.42. */
	cut?: number;
	/** How much of the photo shows unlit, 0–1. Default 0.3. */
	ambient?: number;
	/** How far the photo goes grey, 0–1. Default 0.9. */
	grey?: number;
	/** Light bleeding round each shape, 0–1. Default 0.45. */
	glow?: number;
	/** How hard the projector stutters each cycle, 0–1; 0 for never. Default 0.6. */
	flicker?: number;
	/** Seconds one cycle takes (the grid drifts one row). Default 10. */
	loop?: number;
	/** Where the cycle starts, so two canvases differ. Default 0. */
	seed?: number;
	/** Plays it faster or slower; 0 for one still frame. Default 1. */
	speed?: number;
	/** An area where the light is dimmed for copy: centre (0–1 from the top left), radius (share of the height), depth (0–1). */
	quiet?: { x?: number; y?: number; radius?: number; depth?: number } | null;
}

/** The settings' defaults, shared by the shader and the JS twin. */
export declare const PROJECTION_DEFAULTS: {
	color: string;
	tiles: number;
	size: number;
	bend: number;
	cut: number;
	ambient: number;
	grey: number;
	glow: number;
	flicker: number;
	loop: number;
	seed: number;
};

/** The stutter's moments, as shares of the cycle: [off, on] pairs. */
export declare const STUTTER: readonly [number, number][];

/** The settings, filled with the defaults. */
export declare function projectionSettings(config: Partial<LightProjectionConfig>): typeof PROJECTION_DEFAULTS & Partial<LightProjectionConfig> & { speed: number };

/** Draws one cell of the projected grid, the shape in its middle (opaque, the rest clear). Rejects when the shape can't be loaded. */
export declare function projectionCell(config: Pick<LightProjectionConfig, 'mark'> & Partial<LightProjectionConfig>): Promise<HTMLCanvasElement>;

/** Where the projector is in its cycle at a time: the moment (also how far the grid has drifted, in rows) and how bright the light is. */
export declare function beamAt(config: Partial<LightProjectionConfig>, t: number): { phase: number; on: number };

/** Where a point (0–1 of the width and height) falls in the projected grid: which cell, and where in it. */
export declare function cellAt(
	config: Partial<LightProjectionConfig>,
	x: number,
	y: number,
	at: { aspect: number; depth?: number; phase?: number },
): { col: number; row: number; u: number; v: number };

/** A CSS `background` that stands in before the shader starts and without WebGL: the photo, dimmed. */
export declare function projectionStill(config: Pick<LightProjectionConfig, 'photo'> & Partial<LightProjectionConfig>): string;

/** Starts the projection on an element (its first canvas). Returns a function that stops it. */
export declare function lightProjection(el: HTMLElement, config: LightProjectionConfig): () => void;
