/** Where one field of a uniform block sits, and how its numbers are laid out. */
export interface UniformField {
	type: string;
	/** Where it starts, in bytes. */
	offset: number;
	scalar: 'f32' | 'i32' | 'u32';
	/** Numbers in each run (a vector, or a matrix's column), how many runs, and the bytes from one to the next. */
	width: number;
	runs: number;
	step: number;
}

export interface UniformLayout {
	fields: Record<string, UniformField>;
	/** The whole block, in bytes. */
	size: number;
}

/** A number, a boolean (1 or 0), a list of numbers, or for an array or a matrix a list of lists. */
export type UniformValue = number | boolean | ArrayLike<number> | ArrayLike<ArrayLike<number>>;

export interface UniformBlock {
	/** The block, as the GPU takes it. */
	bytes: ArrayBuffer;
	/** Writes some fields; the others keep what they had. Throws for a name or a length that isn't the block's. */
	set(values: Record<string, UniformValue>): void;
	/** The fields nothing has written yet. */
	unset(): string[];
}

/** Where each field sits by WGSL's rules for a uniform block; throws for a type one can't hold (`array<f32, 8>`: use `array<vec4f, 2>`). */
export declare function uniformLayout(fields: Record<string, string>): UniformLayout;
/** The WGSL struct for a block's fields. */
export declare function uniformStruct(name: string, fields: Record<string, string>): string;
/** A block to write plain values into, all zeros. */
export declare function uniformBlock(layout: UniformLayout): UniformBlock;
