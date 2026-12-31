/** What sizes a canvas of one pixel a dot. */
export interface DotCanvas {
	/** The stage's `scale`: a pixel a dot. */
	scale: number;
	/** For the `resize` of a stage with `ownSize`: sizes its canvas to the element in whole dots; returns the element's own size in dots, which may end part of the way through one. */
	fit(canvas: HTMLCanvasElement): [number, number];
	/** Takes its styles off the canvas again. */
	clear(canvas: HTMLCanvasElement | null): void;
}

/** Lays an element out in square dots, one canvas pixel each, scaled up. `dot` is a dot's side in CSS px, rounded to whole screen pixels. */
export declare function dotCanvas(el: HTMLElement, dot: number): DotCanvas;
