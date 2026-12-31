/** Loads and decodes an image with CORS, for a WebGPU texture. Rejects when it cannot be loaded. */
export function loadImage(src: string): Promise<HTMLImageElement>;

/** The texture-coordinate scale that makes a picture cover a box (CSS `object-fit: cover`), for `coverUv`. */
export function coverScale(imageAspect: number, boxAspect: number): [number, number];

