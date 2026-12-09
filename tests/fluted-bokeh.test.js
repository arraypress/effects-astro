import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOKEH_GLASS, MAX_LIGHTS, bokehLights, bokehAt, reedSample, blockSample, blockExposure, bokehColors, bokehStill } from '../src/runtime/fluted-bokeh.js';

test('the lights come from the seed: the same seed, the same lights; another seed, others', () => {
	const a = bokehLights({ seed: 4, lights: 5 });
	assert.deepEqual(a, bokehLights({ seed: 4, lights: 5 }));
	assert.notDeepEqual(a, bokehLights({ seed: 5, lights: 5 }));
	assert.equal(a.length, 5);
	assert.equal(bokehLights({ lights: 40 }).length, MAX_LIGHTS);
	for (const l of a) assert.ok(l.x > 0 && l.x < 1 && l.y > 0 && l.y < 1);
});

test('a light is brightest at its centre and fades away from it', () => {
	const c = { lights: 1, seed: 2, drift: 0, colors: ['#ffffff', '#ffffff'] };
	const [l] = bokehLights(c);
	const at = bokehAt(c, l.x, l.y, 0.8)[1];
	const near = bokehAt(c, l.x, Math.min(0.99, l.y + 0.1), 0.8)[1];
	const far = bokehAt(c, l.x < 0.5 ? 0.98 : 0.02, l.y < 0.5 ? 0.98 : 0.02, 0.8)[1];
	assert.ok(at > near && near > far && at > 0.9 && far < 0.05, `${at} ${near} ${far}`);
});

test('the lights wander with time', () => {
	const c = { lights: 3, seed: 1, rate: 0.3 };
	let moved = 0;
	for (let y = 0.05; y < 1; y += 0.1) for (let x = 0.05; x < 1; x += 0.1) moved += Math.abs(bokehAt(c, x, y, 0.8, 0)[0] - bokehAt(c, x, y, 0.8, 1.7)[0]);
	assert.ok(moved > 0.3, `${moved}`);
});

test('each flute shows a squeezed slice about its own centre', () => {
	const flutes = 20;
	for (let i = 0; i < flutes; i++) {
		const centre = (i + 0.5) / flutes;
		assert.ok(Math.abs(reedSample(centre, flutes, 0.3).x - centre) < 1e-9);
		const a = reedSample(i / flutes + 1e-6, flutes, 0.3);
		const b = reedSample((i + 1) / flutes - 1e-6, flutes, 0.3);
		assert.ok(Math.abs(b.x - a.x - 0.3 / flutes) < 1e-4);
	}
});

test('a glass block shows a slice about its own centre, and its rim sees past the block', () => {
	const across = 8;
	const down = 10;
	const hw = 0.5 / across;
	const hh = 0.5 / down;
	/**
	 * Where a place in the first block looks, the place given as the shader counts it (−1 to 1 each way).
	 *
	 * @param {number} lx Across the block.
	 * @param {number} ly Down it.
	 * @param {number} squeeze The share its middle shows.
	 * @returns {{ x: number, y: number }} Where it looks, from the block's centre, in half-blocks.
	 */
	const look = (lx, ly, squeeze) => {
		const p = blockSample(hw * (1 + lx), hh * (1 + ly), across, down, squeeze);
		return { x: (p.x - hw) / hw, y: (p.y - hh) / hh };
	};
	// every block's centre looks at itself
	for (let j = 0; j < down; j++) {
		for (let i = 0; i < across; i++) {
			const p = blockSample((i + 0.5) / across, (j + 0.5) / down, across, down, 0.3);
			assert.ok(Math.abs(p.x - (i + 0.5) / across) < 1e-9 && Math.abs(p.y - (j + 0.5) / down) < 1e-9);
			assert.ok(Math.abs(p.localX) < 1e-9 && Math.abs(p.localY) < 1e-9);
		}
	}
	for (const squeeze of [0.25, 0.32, 0.4]) {
		// the middle is a plain slice, stretched as a flute's is
		assert.ok(Math.abs(look(0.1, 0, squeeze).x - 0.1 * squeeze * 1.6) < 1e-9);
		assert.ok(Math.abs(look(0, -0.1, squeeze).y + 0.1 * squeeze * 1.6) < 1e-9);
		// the picture never folds back on itself, and it bends more the farther out: a pillow
		let last = look(-0.99, 0, squeeze).x;
		let step = Infinity;
		for (let i = -98; i <= 0; i++) {
			const at = look(i / 100, 0, squeeze).x;
			assert.ok(at > last, `folds at ${i / 100}`);
			assert.ok(at - last <= step + 1e-9, `flattens at ${i / 100}`);
			step = at - last;
			last = at;
		}
		// the rim sees past the block's own edge, the same on every side and into the corners
		const rim = look(0.999, 0, squeeze).x;
		assert.ok(rim > 1.5, `${rim}`);
		assert.ok(Math.abs(look(-0.999, 0, squeeze).x + rim) < 1e-9 && Math.abs(look(0, 0.999, squeeze).y - rim) < 1e-9);
		const corner = look(0.9, 0.9, squeeze);
		assert.ok(Math.abs(corner.x - corner.y) < 1e-9 && corner.x > 1);
	}
	// and no squeeze at all is no picture: the whole block shows its centre
	assert.deepEqual(look(0.7, -0.4, 0), { x: 0, y: 0 });
});

test('two to four colours, and a CSS-only still with the glass over the lights', () => {
	assert.equal(bokehColors({ colors: ['#111111', '#222222', '#333333', '#444444', '#555555'] }).length, 4);
	for (const mode of BOKEH_GLASS) {
		const css = bokehStill({ mode, background: '#050302' });
		assert.doesNotMatch(css, /url\(|data:/);
		assert.match(css, /^repeating-linear-gradient\(90deg/);
		assert.match(css, /, #050302$/);
	}
	// the blocks' still has joints both ways, in the rows the shader counts: 8 across a 4:5 card is 10 down
	/**
	 * A still's repeating gradients: each one's angle and how often it repeats (its last stop).
	 *
	 * @param {string} css The still.
	 * @returns {string[]} Each as `angle:period`.
	 */
	const grids = (css) => [...css.matchAll(/repeating-linear-gradient\((\d+)deg.*?([\d.]+)%\)(?=, r)/g)].map((m) => `${m[1]}:${m[2]}`);
	assert.deepEqual(grids(bokehStill({ mode: 'blocks', flutes: 8 }, 0.8)), ['90:12.50', '180:10.00']);
	assert.deepEqual(grids(bokehStill({ mode: 'blocks', flutes: 8 }, 2)), ['90:12.50', '180:25.00']);
	assert.deepEqual(grids(bokehStill({ mode: 'blocks', flutes: 7 }, 0.8)), ['90:14.29', '180:11.11']); // whole rows: 9, not 8.75
	assert.deepEqual(grids(bokehStill({ mode: 'reeds', flutes: 8 }, 0.8)), ['90:12.50']);
});

test('a wall of large lights is turned down so it keeps its colour; a few small ones and the reeds are left alone', () => {
	assert.equal(blockExposure({ mode: 'blocks', lights: 4, size: 0.18, seed: 3 }), 1);
	const many = blockExposure({ mode: 'blocks', lights: 6, size: 0.26, seed: 3 });
	assert.ok(many > 0.4 && many < 0.75, `six large lights are turned down, not out (${many})`);
	assert.ok(blockExposure({ mode: 'blocks', lights: 6, size: 0.26, seed: 3 }, 1.6) > many, 'a wider wall has more room for them');
	assert.equal(blockExposure({ mode: 'reeds', lights: 8, size: 0.4 }), 1);
});
