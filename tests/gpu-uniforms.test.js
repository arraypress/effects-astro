import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uniformLayout, uniformStruct, uniformBlock } from '../src/runtime/uniforms.js';

const offsets = (fields) => { const { fields: f, size } = uniformLayout(fields); return { ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.offset])), size }; };
const block = (fields, values) => { const b = uniformBlock(uniformLayout(fields)); b.set(values); return new Float32Array(b.bytes); };

test('fields sit where WGSL puts them: a vec3f on 16, the f32 after it in the 4 left over', () => {
	assert.deepEqual(offsets({ a: 'f32', b: 'vec3f', c: 'f32', d: 'vec2f' }), { a: 0, b: 16, c: 28, d: 32, size: 48 });
	assert.deepEqual(offsets({ a: 'f32', b: 'vec2f', c: 'f32', d: 'vec4f' }), { a: 0, b: 8, c: 16, d: 32, size: 48 });
	assert.deepEqual(offsets({ a: 'vec3f', b: 'vec3f' }), { a: 0, b: 16, size: 32 });
	// the example in the WGSL specification (13.4.4), without its nested struct
	assert.deepEqual(offsets({ a: 'f32', b: 'f32', c: 'vec2f', d: 'vec3f', e: 'f32' }), { a: 0, b: 4, c: 8, d: 16, e: 28, size: 32 });
	assert.equal(offsets({ a: 'f32' }).size, 16);
});

test('arrays and matrices: items 16 apart, columns placed like vectors', () => {
	assert.deepEqual(offsets({ t: 'f32', ramp: 'array<vec3f, 3>', after: 'f32' }), { t: 0, ramp: 16, after: 64, size: 80 });
	assert.deepEqual(offsets({ m: 'mat4x4f', n: 'mat3x3f', k: 'mat2x2f', z: 'f32' }), { m: 0, n: 64, k: 112, z: 128, size: 144 });
	assert.deepEqual([...block({ ramp: 'array<vec3f, 2>' }, { ramp: [[1, 2, 3], [4, 5, 6]] })], [1, 2, 3, 0, 4, 5, 6, 0]);
	assert.deepEqual([...block({ m: 'mat3x3f' }, { m: [1, 2, 3, 4, 5, 6, 7, 8, 9] })], [1, 2, 3, 0, 4, 5, 6, 0, 7, 8, 9, 0]);
	assert.deepEqual([...block({ m: 'mat2x2f' }, { m: [[1, 2], [3, 4]] })], [1, 2, 3, 4]);
	assert.deepEqual([...block({ m: 'array<mat3x3f, 2>' }, { m: Array.from({ length: 18 }, (_, i) => i + 1) })].filter((_, i) => i % 4 !== 3), Array.from({ length: 18 }, (_, i) => i + 1));
});

test('what a uniform block cannot hold is refused, not misplaced', () => {
	assert.throws(() => uniformLayout({ a: 'array<f32, 8>' }), /vec4f/);
	assert.throws(() => uniformLayout({ a: 'array<vec2f, 4>' }), /multiple of 16/);
	assert.throws(() => uniformLayout({ a: 'sampler' }), /sampler/);
	assert.throws(() => uniformLayout({ a: 'vec3' }), /vec3/);
});

test('plain values: numbers, booleans, lists, typed arrays and whole numbers as their own bits', () => {
	const b = uniformBlock(uniformLayout({ on: 'f32', n: 'u32', i: 'i32', at: 'vec2f' }));
	b.set({ on: true, n: 7, i: -2 });
	b.set({ at: new Float32Array([0.5, 0.25]) });
	assert.equal(new Float32Array(b.bytes)[0], 1);
	assert.equal(new Uint32Array(b.bytes)[1], 7);
	assert.equal(new Int32Array(b.bytes)[2], -2);
	assert.deepEqual([...new Float32Array(b.bytes, 16, 2)], [0.5, 0.25]);
});

test('a name or a length that is not the block\'s throws, and what was never set is known', () => {
	const b = uniformBlock(uniformLayout({ time: 'f32', light: 'vec3f' }));
	assert.throws(() => b.set({ tiem: 1 }), /tiem/);
	assert.throws(() => b.set({ light: [1, 2] }), /3 numbers, not 2/);
	assert.throws(() => b.set({ time: [1, 2] }), /1 numbers, not 2/);
	b.set({ time: 1 });
	assert.deepEqual(b.unset(), ['light']);
});

test('the struct is written from the same fields', () => {
	assert.equal(uniformStruct('U', { time: 'f32', ramp: 'array<vec3f, 3>' }), 'struct U {\n\ttime: f32,\n\tramp: array<vec3f, 3>,\n}\n');
});
