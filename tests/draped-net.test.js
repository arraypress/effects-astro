import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NET_SHAPES, netAt, netColors, netSize, netStill } from '../src/runtime/draped-net.js';

test('folds: the sheet doubles over at its usual depth, and lies flat at 0', () => {
	/** How many times the net turns back on itself along a line across it. */
	const turns = (fold) => {
		let n = 0;
		for (const l of [-0.4, 0, 0.4]) {
			let last = 1;
			for (let a = -1.2; a < 1.2; a += 0.004) {
				// (seen straight on, as it hangs)
				const way = Math.sign(netAt({ fold, angle: 0 }, a + 0.004, l, 0.8).x - netAt({ fold, angle: 0 }, a, l, 0.8).x);
				if (way !== last) n++;
				last = way;
			}
		}
		return n;
	};
	assert.equal(turns(0), 0);
	assert.ok(turns(1) >= 4, String(turns(1)));
	assert.ok(turns(1.5) > turns(1));
});

test('folds: the sheet covers the whole canvas, whatever its shape and however it is turned', () => {
	// what the sheet's outline goes right round is covered by the sheet, however often it is folded
	for (const aspect of [0.5, 0.8, 1.78, 2.6]) for (const angle of [-60, -24, 0, 40, 90]) for (const gather of [0, 0.6, 0.85]) for (const fold of [0, 1, 1.5]) for (const time of [0, 9]) {
		const c = { angle, gather, fold, seed: 2.5 };
		const [across, along] = netSize(c, aspect);
		const n = 150;
		const side = Array.from({ length: n }, (_, i) => i / n - 0.5);
		const outline = [...side.map((t) => [t, -0.5]), ...side.map((t) => [0.5, t]), ...side.map((t) => [-t, 0.5]), ...side.map((t) => [-0.5, -t])].map(([a, l]) => netAt(c, a * across, l * along, aspect, time));
		for (const [x, y] of [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]].map(([x, y]) => [(x * aspect) / 2, y / 2])) {
			let turned = 0;
			outline.forEach((p, i) => {
				const q = outline[(i + 1) % outline.length];
				const d = Math.atan2(q.y - y, q.x - x) - Math.atan2(p.y - y, p.x - x);
				turned += d - 2 * Math.PI * Math.round(d / (2 * Math.PI));
			});
			assert.ok(Math.abs(turned) > 6, `aspect ${aspect}, angle ${angle}, gather ${gather}, fold ${fold}, at ${time}: bare at ${x}, ${y}`);
		}
	}
});

test('a funnel closes up round its throat', () => {
	const c = { shape: 'funnel', fold: 1.2 };
	const [round, down] = netSize(c, 0.8);
	for (const l of [0, 0.3 * down, down]) {
		const [a, b] = [netAt(c, 0, l, 0.8, 3), netAt(c, round, l, 0.8, 3)];
		assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 1e-9);
	}
	assert.ok(netAt(c, 0, down, 0.8).z < netAt(c, 0, 0.3, 0.8).z, 'and runs away from the eye');
});

test('it repeats exactly every loop, and moves in between', () => {
	for (const shape of NET_SHAPES) {
		const c = { shape, loop: 20, seed: 1.2 };
		const at = (t) => netAt(c, 0.3, 0.4, 0.8, t);
		assert.ok(Math.hypot(at(0).x - at(20).x, at(0).y - at(20).y) < 1e-9, shape);
		assert.ok(Math.hypot(at(0).x - at(7).x, at(0).y - at(7).y) > 1e-3, shape);
	}
});

test('three colours, and a CSS-only still of each shape', () => {
	assert.deepEqual(netColors({ colors: ['#111111', '#333333'] }), ['#111111', '#333333', '#333333']);
	for (const shape of NET_SHAPES) {
		const css = netStill({ shape, background: '#050302' });
		assert.doesNotMatch(css, /url\(|data:|NaN|undefined/);
		assert.match(css, /, #050302$/);
	}
});
