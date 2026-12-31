import type { PaperConfig } from './paper.js';
import type { SamplerKind } from './gpu.js';
import type { UniformValue } from './uniforms.js';

export type { PaperConfig, PaperShaderName } from './paper.js';
export { paperSettings } from './paper.js';

/** One of Paper's shaders in WGSL: the settings and the pictures it reads, and what makes its picture from the person's. */
export interface PaperShader {
	uniforms: Record<string, string>;
	textures?: Record<string, SamplerKind>;
	prepare?: (src: string) => Promise<{ pngBlob?: Blob; blob?: Blob }>;
	shader: string;
}

/** A shader, by its file name. Rejects when there is none by that name. */
export declare function loadPaperShader(name: string): Promise<PaperShader>;

/** Picks out of some values those a shader reads, as it reads them. */
export declare function valuesFor(uniforms: PaperShader['uniforms']): (values: Record<string, any>) => Record<string, UniformValue>;

/** Starts a Paper shader in `el`'s canvas, drawn with WebGPU; without it the canvas is removed and the element's background shows. Returns a function that stops it. */
export declare function paperShader(el: HTMLElement, config: PaperConfig): () => void;
