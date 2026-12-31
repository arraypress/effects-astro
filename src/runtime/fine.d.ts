/** What a texture of fine numbers is kept in: two of them a pixel, each as two half floats. */
export const FINE_FORMAT: 'rgba16float';

/** WGSL for a texture of fine numbers, two a pixel: `finePack(v)` as a pass writes them, `fineCell(kept, cell)` at a pixel and `fineAt(kept, uv)` at a point, blended from the four pixels round it. */
export const WGSL_FINE: string;
