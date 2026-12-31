/** WGSL: `toOklab`, `fromOklab` and `oklabMix(a, b, t)`, with sRGB colours in and out. */
export declare const WGSL_OKLAB: string;
/** WGSL: `hash33(p: vec3f) -> vec3f`, three values 0–1 from three inputs. */
export declare const WGSL_HASH33: string;
/** WGSL: `quietOpen(uv, quiet)`, 0 at a quiet area's centre rising to 1 at its edge (`quiet` from `quietUniform`; `uv` centred, y up). */
export declare const WGSL_QUIET: string;
/** WGSL: `coverUv(uv, scale)`, a 0–1 box coordinate to a picture's, cropped to cover (scale from `coverScale`). */
export declare const WGSL_COVER: string;
/** WGSL: `hash(p)`, smooth value `noise(p)` and five-octave `fbm(p)`, each 0–1 from a `vec2f`. */
export declare const WGSL_NOISE: string;
/** WGSL: `pal(t, colours)`, three Oklab colours (an `array<vec3f, 3>` setting) looped and eased, in sRGB. Includes WGSL_OKLAB. */
export declare const WGSL_PALETTE: string;
/** Flat colour channels as the list of threes a `vec3f` array setting takes. */
export declare function paletteList(channels: ArrayLike<number>): number[][];
/** WGSL: `grad(p)`, a lattice point's gradient, and `gnoise(p)`, gradient noise 0–1. */
export declare const WGSL_GRADIENT_NOISE: string;
/** WGSL: `noiseField(p, evo, wt)`, five warped octaves of gradient noise, 0–1. Needs WGSL_GRADIENT_NOISE. */
export declare const WGSL_NOISE_FIELD: string;
/** WGSL: `bayer8(cell)`, the 8 × 8 ordered-dither threshold 0–63/64 at a dot. */
export declare const WGSL_BAYER: string;
/** Three colours as `pal` takes them, in Oklab: nine channels (`paletteList` makes them a list). Fewer than three repeat. */
export declare function paletteUniform(colors: string[]): Float32Array;
/** A quiet area as `quietOpen` takes it: centre (centred, in heights, y up), radius and depth; all 0 for none. */
export declare function quietUniform(quiet: { x?: number; y?: number; radius?: number; depth?: number } | null | undefined, aspect: number): [number, number, number, number];
