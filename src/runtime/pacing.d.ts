/** The frame rate a slow effect asks for (30): half a 60 Hz screen's work, nothing to see for it. */
export declare const SLOW_FPS: number;

/** A frame-rate cap: given the seconds since the last frame, the seconds to draw (the passed-over frames' with its own) or 0 to pass it over. */
export declare function frameGate(fps: number, lead?: number): (dt: number) => number;

/** A stage's own cap, taking turns with the page's others (every other one starts half a gap ahead); null for no cap. */
export declare function stageGate(fps: number | undefined): ((dt: number) => number) | null;

/** The share of the pixel ratio a stage draws at, stepped down while frames run slow. */
export interface AdaptiveShare {
	/** The share to draw at now, 0.5–1. */
	share(): number;
	/** Hears a frame's time in seconds; true when the share has changed. */
	note(dt: number): boolean;
}

/** Lowers the resolution while frames run slow, a step at a time; a step that does not help is taken back and adjusting stops. */
export declare function adaptiveShare(): AdaptiveShare;
