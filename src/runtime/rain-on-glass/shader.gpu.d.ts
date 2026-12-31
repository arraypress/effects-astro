import type { SamplerKind } from '../gpu.js';

/** What the shader reads, as `u.name`, with their WGSL types. */
export declare const UNIFORMS: Record<string, string>;
/** The pictures it reads: the photo, its soft copy (`backdrop`) and where the glass is wiped (its rows from the bottom up). */
export declare const TEXTURES: Record<'photo' | 'softCopy' | 'wiped', SamplerKind>;
/** The rain on glass fragment shader: procedural beads and runners, each a lens onto the photo, over its soft, fogged copy. */
export declare const SHADER: string;
