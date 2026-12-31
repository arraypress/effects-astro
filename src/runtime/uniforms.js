/**
 * @module @arraypress/effects-astro/uniforms
 *
 * A shader's settings as one block of bytes. WebGPU has no `uniform1f`: a
 * shader reads a struct from a buffer, and every field has to sit where WGSL
 * expects it (a `vec3f` starts on a multiple of 16 bytes, an array's items
 * are 16 apart), or the picture is quietly wrong.
 *
 * So the fields are written down once, as `{ time: 'f32', light: 'vec3f',
 * ramp: 'array<vec3f, 3>' }`: `uniformStruct` writes the WGSL struct from
 * them and `uniformBlock` places plain values by the same rules. Nothing
 * here touches the GPU.
 *
 * The rules (WGSL's "uniform" address space): f32, i32 and u32 take 4 bytes on
 * a 4; vec2f 8 on an 8; vec3f 12 on a 16 (a lone f32 may sit in the 4 left
 * over); vec4f 16 on a 16; a matrix is its columns, each placed like a vector of
 * its height; an array's items are its type's size rounded up to its alignment
 * apart, and that must be a multiple of 16: an `array<f32, 8>` is refused, as WGSL refuses it (use
 * `array<vec4f, 2>`). The whole is rounded up to a multiple of 16.
 */

/** Each scalar and vector: its alignment, its size and how many numbers it takes. */
const VECTORS = {
	f32: [4, 4, 1],
	i32: [4, 4, 1],
	u32: [4, 4, 1],
	vec2f: [8, 8, 2],
	vec3f: [16, 12, 3],
	vec4f: [16, 16, 4],
};

/**
 * @typedef {object} Field
 * @property {string} type Its WGSL type.
 * @property {number} offset Where it starts, in bytes.
 * @property {'f32' | 'i32' | 'u32'} scalar What its numbers are.
 * @property {number} width Numbers in each run (a vector, or a matrix's column).
 * @property {number} runs How many runs (columns times items).
 * @property {number} step Bytes from one run to the next.
 *
 * @typedef {object} Layout
 * @property {Record<string, Field>} fields Each field's place.
 * @property {number} size The whole block, in bytes.
 */

/**
 * One type's shape.
 *
 * @param {string} type A WGSL type: `f32`, `vec3f`, `mat4x4f`, `array<vec4f, 3>`…
 * @returns {{ align: number, size: number, scalar: 'f32' | 'i32' | 'u32', width: number, runs: number, step: number }} Its shape.
 * @throws {TypeError} For a type a uniform block can't hold.
 */
function shapeOf(type) {
	const vector = VECTORS[/** @type {keyof typeof VECTORS} */ (type)];
	if (vector) {
		const [align, size, width] = vector;
		return { align, size, scalar: type === 'i32' || type === 'u32' ? type : 'f32', width, runs: 1, step: size };
	}
	const matrix = /^mat([234])x([234])f$/.exec(type);
	if (matrix) {
		// its columns, each placed like a vector of its height (a vec3f column takes 16)
		const columns = Number(matrix[1]);
		const [align, size, width] = VECTORS[/** @type {keyof typeof VECTORS} */ (`vec${matrix[2]}f`)];
		const step = Math.ceil(size / align) * align;
		return { align, size: step * columns, scalar: 'f32', width, runs: columns, step };
	}
	const array = /^array<\s*([\w]+)\s*,\s*(\d+)\s*>$/.exec(type);
	if (array) {
		const item = shapeOf(array[1]);
		const count = Number(array[2]);
		const stride = Math.ceil(item.size / item.align) * item.align;
		if (stride % 16) throw new TypeError(`${type}: items ${stride} bytes apart; a uniform array needs a multiple of 16 (pack them into vec4f)`);
		// a matrix's columns run on through the array: its stride is whole columns
		return { align: item.align, size: stride * count, scalar: item.scalar, width: item.width, runs: item.runs * count, step: item.runs > 1 ? item.step : stride };
	}
	throw new TypeError(`Not a type a uniform block can hold: ${type}`);
}

/**
 * Where each field of a block sits.
 *
 * @param {Record<string, string>} fields Each field's name and WGSL type, in order.
 * @returns {Layout} Their places, and the block's size.
 * @throws {TypeError} For a type a uniform block can't hold.
 */
export function uniformLayout(fields) {
	/** @type {Record<string, Field>} */
	const out = {};
	let at = 0;
	for (const [name, type] of Object.entries(fields)) {
		const { align, size, scalar, width, runs, step } = shapeOf(type);
		at = Math.ceil(at / align) * align;
		out[name] = { type, offset: at, scalar, width, runs, step };
		at += size;
	}
	return { fields: out, size: Math.max(16, Math.ceil(at / 16) * 16) };
}

/**
 * The WGSL struct for a block's fields.
 *
 * @param {string} name The struct's name.
 * @param {Record<string, string>} fields Each field's name and WGSL type, in order.
 * @returns {string} The struct.
 */
export function uniformStruct(name, fields) {
	return `struct ${name} {\n${Object.entries(fields).map(([field, type]) => `\t${field}: ${type},\n`).join('')}}\n`;
}

/**
 * @typedef {number | boolean | ArrayLike<number> | ArrayLike<ArrayLike<number>>} UniformValue
 *
 * @typedef {object} UniformBlock
 * @property {ArrayBuffer} bytes The block, as the GPU takes it.
 * @property {(values: Record<string, UniformValue>) => void} set Writes some fields; the others keep what they had.
 * @property {() => string[]} unset The fields nothing has written yet.
 */

/**
 * A block to write plain values into: a number (or a boolean, 1 or 0), a
 * list of numbers, or for an array or a matrix a list of lists.
 *
 * @param {Layout} layout The fields' places (`uniformLayout`).
 * @returns {UniformBlock} The block, all zeros.
 */
export function uniformBlock(layout) {
	const bytes = new ArrayBuffer(layout.size);
	const views = { f32: new Float32Array(bytes), i32: new Int32Array(bytes), u32: new Uint32Array(bytes) };
	const waiting = new Set(Object.keys(layout.fields));
	return {
		bytes,
		set(values) {
			for (const [name, value] of Object.entries(values)) {
				const field = layout.fields[name];
				if (!field) throw new TypeError(`No uniform named ${name}`);
				const { scalar, width, runs, step, offset } = field;
				const view = views[scalar];
				/** @type {number[]} */
				const numbers = typeof value === 'object' ? Array.from(/** @type {ArrayLike<any>} */ (value)).flatMap((v) => (typeof v === 'object' ? Array.from(v) : v)) : [Number(value)];
				if (numbers.length !== width * runs) throw new TypeError(`${name} is ${field.type}: it takes ${width * runs} numbers, not ${numbers.length}`);
				for (let run = 0; run < runs; run++) {
					for (let i = 0; i < width; i++) view[(offset + run * step) / 4 + i] = numbers[run * width + i];
				}
				waiting.delete(name);
			}
		},
		unset: () => [...waiting],
	};
}
