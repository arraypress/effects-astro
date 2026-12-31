import type { ShaderBackgroundConfig, ShaderBackgroundName } from './shader-background.js';

export type { ShaderBackgroundConfig, ShaderBackgroundName } from './shader-background.js';

/** A shader background's fragment shader (WGSL), and the settings it reads as `u.name` with their WGSL types. */
export interface BackgroundShader {
	uniforms: Record<string, string>;
	shader: string;
}

/** Every shader background's shader and the settings it reads, by name. */
export declare const SHADER_BACKGROUNDS: Record<ShaderBackgroundName, BackgroundShader>;

/** Starts a shader background in `el`'s canvas (its first), drawn with WebGPU; without it the canvas is removed and soft gradients in the same colours stand in. Returns a function that stops it. */
export declare function shaderBackground(el: HTMLElement, config: ShaderBackgroundConfig): () => void;
