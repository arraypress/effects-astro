import type { OceanQuality } from './shader.js';

export type { OceanQuality } from './shader.js';

/** What the shader reads, as `u.name`, for a budget: each setting's name and WGSL type. */
export declare function oceanUniforms(quality: OceanQuality): Record<string, string>;

/** The ocean's fragment shader (WGSL) for a budget (an even number of waves). */
export declare function oceanShader(quality: OceanQuality): string;
