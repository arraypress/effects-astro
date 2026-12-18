import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RIB_MODES, ridgeAt, lightAt, ribColors, ribbedStill } from '../src/runtime/ribbed-wave.js';

test('wave: the ridges never cross, however far it bends', () => {
	for (const amplitude of [0.05, 0.12, 0.2]) {
		const c = { mode: 'wave', amplitude, angle: -30, seed: 1.3 };
		for (let x = -0.4; x <= 0.4; x += 0.05) {
			for (let y = -0.5; y <= 0.5; y += 0.05) {
				const { gx, gy } = ridgeAt(c, x, y, 0.8);
				// across the ridges (the normal to their direction), u always grows
				const r = (-30 * Math.PI) / 180;
				assert.ok(-Math.sin(r) * gx + Math.cos(r) * gy > 0, `amplitude ${amplitude} at ${x}, ${y}`);
			}
		}
	}
});

test('wave: the gradient is the slope of u (checked by finite differences)', () => {
	for (const mode of RIB_MODES) {
		const c = { mode, ridges: 30, twist: 0.8, centre: [1.2, 1.1] };
		const h = 1e-5;
		for (const [x, y] of [[0.1, -0.2], [-0.3, 0.3], [0.2, 0.4]]) {
			const p = ridgeAt(c, x, y, 0.8, 2);
			const dx = (ridgeAt(c, x + h, y, 0.8, 2).u - ridgeAt(c, x - h, y, 0.8, 2).u) / (2 * h);
			const dy = (ridgeAt(c, x, y + h, 0.8, 2).u - ridgeAt(c, x, y - h, 0.8, 2).u) / (2 * h);
			assert.ok(Math.abs(dx - p.gx) < 1e-3 * Math.max(1, Math.abs(dx)), `${mode} gx`);
			assert.ok(Math.abs(dy - p.gy) < 1e-3 * Math.max(1, Math.abs(dy)), `${mode} gy`);
		}
	}
});

test('the wave travels: the same point moves across the ridges with time', () => {
	const c = { mode: 'wave', rate: 0.1 };
	assert.ok(Math.abs(ridgeAt(c, 0, 0, 0.8, 0).u - ridgeAt(c, 0, 0, 0.8, 2.5).u) > 0.5);
});

test('fan: a whole number of ridges, so they close up round the turn', () => {
	const c = { mode: 'fan', ridges: 27.6, twist: 0, amplitude: 0, centre: [0.5, 0.5] };
	// just either side of the seam behind the centre (straight left of it), u differs by a whole number
	const a = ridgeAt(c, -0.3, -1e-7, 0.8).u;
	const b = ridgeAt(c, -0.3, 1e-7, 0.8).u;
	const step = Math.abs(a - b);
	assert.ok(Math.abs(step - Math.round(step)) < 1e-4 && Math.round(step) === 28, String(step));
});

test('the light is a unit vector above the surface, swinging a little with time', () => {
	const a = lightAt({ light: -50, height: 0.4 }, 0);
	assert.ok(Math.abs(Math.hypot(...a) - 1) < 1e-9 && a[2] > 0);
	const b = lightAt({ light: -50, height: 0.4, rate: 0.1 }, 3);
	assert.notDeepEqual(a, b);
	assert.ok(lightAt({ height: 1 })[2] > lightAt({ height: 0 })[2], 'higher stands higher');
});

test('three colours, and a CSS-only still in both modes', () => {
	assert.deepEqual(ribColors({ colors: ['#111111', '#333333'] }), ['#111111', '#333333', '#333333']);
	for (const mode of RIB_MODES) {
		const css = ribbedStill({ mode, background: '#050302' });
		assert.doesNotMatch(css, /url\(|data:/);
		assert.match(css, mode === 'fan' ? /^repeating-conic-gradient/ : /^repeating-linear-gradient/);
		assert.match(css, /, #050302$/);
	}
});
