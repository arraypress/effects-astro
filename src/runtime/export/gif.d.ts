/** Frames as an animated GIF: each frame's RGBA and how long it is held (ms, kept to hundredths of a second). It plays for ever unless `loop` says how many times. Up to 256 colours are kept exactly; more are brought down to the 256 that miss least. A pixel less than half there is clear; one that is soft is laid on `matte` (`[r, g, b]`, 0–255), where given. */
export function encodeGif(o: { width: number; height: number; frames: { data: Uint8ClampedArray | Uint8Array; ms: number }[]; loop?: number; matte?: number[] }): Uint8Array;

/** SVG drawings as an animated GIF of `width` × `height` px, each drawn once however often it is shown. In the browser. */
export function gifOf(frames: { svg: string; ms: number }[], o: { width: number; height: number; loop?: number; matte?: number[] }): Promise<Blob>;

/** At most `most` colours (`0xrrggbb`) for the ones counted, and the place of the one each becomes. */
export function paletteOf(counts: Map<number, number>, most: number): { palette: number[]; index: Map<number, number> };
