/** WGSL: `toOklab`, `fromOklab` and `oklabMix(a, b, t)`, with sRGB colours in and out. */
export declare const WGSL_OKLAB: string;
/** WGSL: `hash33(p: vec3f) -> vec3f`, three values 0–1 from three inputs. */
export declare const WGSL_HASH33: string;
/** WGSL: `quietOpen(uv, quiet)`, 0 at a quiet area's centre rising to 1 at its edge (`quiet` from `quietUniform`; `uv` centred, y up). */
export declare const WGSL_QUIET: string;
/** WGSL: `coverUv(uv, scale)`, a 0–1 box coordinate to a picture's, cropped to cover (scale from `coverScale`). */
export declare const WGSL_COVER: string;
