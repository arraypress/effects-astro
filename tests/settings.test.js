import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withDefaults } from '../src/runtime/settings.js';

test('withDefaults: a setting not given, or given as undefined or null, takes its default; the rest are kept', () => {
	const defaults = Object.freeze({ speed: 1, glow: 1, labels: true });
	assert.deepEqual(withDefaults(defaults, {}), defaults);
	assert.deepEqual(withDefaults(defaults, { speed: undefined, glow: null, labels: false }), { speed: 1, glow: 1, labels: false });
	assert.deepEqual(withDefaults(defaults, { speed: 0, quiet: null }), { speed: 0, glow: 1, labels: true, quiet: null });
});
