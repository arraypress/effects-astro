/** Says how a canvas's picture is put back (it draws its frame again, now, unless it is still there); null when it no longer can. */
export declare function repaintWith(canvas: HTMLCanvasElement, paint: (() => void) | null): void;
/** Makes sure a canvas holds its picture for the rest of this task: call it, then read the canvas, with no `await` between. Harmless on any other canvas. */
export declare const repaint: (canvas: HTMLCanvasElement) => void;
