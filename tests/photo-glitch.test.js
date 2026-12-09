import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GLITCH_DEFAULTS, SIGNAL, CHROMA, burstAt, signalAt, areaOf, photoGlitchStill } from '../src/runtime/photo-glitch.js';

test('the cycle repeats exactly, and a seed starts it somewhere else', () => {
	const c = { loop: 8, seed: 3 };
	for (let t = 0; t < 8; t += 0.37) {
		const a = signalAt(c, t),
			b = signalAt(c, t + 8),
			d = signalAt(c, t + 24);
		for (const key of ['phase', 'presence', 'burst', 'sweep']) {
			assert.ok(Math.abs(a[key] - b[key]) < 1e-9, `${key} at ${t}`);
			assert.ok(Math.abs(a[key] - d[key]) < 1e-9, `${key} at ${t}, three cycles on`);
		}
	}
	assert.notEqual(signalAt({ seed: 0 }, 1).phase, signalAt({ seed: 1 }, 1).phase);
	assert.equal(signalAt({}, 0).phase, 0);
});

test('it holds whole, breaks up, is gone, and comes back whole', () => {
	const at = (p, extra = {}) => signalAt({ loop: 10, ...extra }, p * 10);
	// holding: all of it there, the line not started
	for (const p of [0, 0.1, 0.3, SIGNAL.breaks - 0.01]) {
		assert.equal(at(p).presence, 1);
		assert.ok(at(p).sweep < 0);
	}
	// breaking up: it goes steadily
	let last = 1;
	for (let p = SIGNAL.breaks; p <= SIGNAL.gone; p += 0.01) {
		const now = at(p).presence;
		assert.ok(now <= last + 1e-12, `at ${p}`);
		last = now;
	}
	// gone, all the way by default
	assert.ok(at((SIGNAL.gone + SIGNAL.returns) / 2).presence < 1e-9);
	// coming back: the line runs down the frame and the picture returns behind it
	const mid = at((SIGNAL.returns + SIGNAL.back) / 2);
	assert.ok(Math.abs(mid.sweep - 0.5) < 1e-9);
	assert.ok(Math.abs(mid.presence - 0.5) < 1e-9);
	// whole again, the line gone
	for (const p of [SIGNAL.back + 0.001, 0.9, 0.999]) {
		assert.equal(at(p).presence, 1);
		assert.ok(at(p).sweep > 1);
	}
	assert.ok(SIGNAL.breaks < SIGNAL.gone && SIGNAL.gone < SIGNAL.returns && SIGNAL.returns < SIGNAL.back && SIGNAL.back < 1);
});

test('fade sets how far it drops out: never with 0, part of the way between', () => {
	const gone = ((SIGNAL.gone + SIGNAL.returns) / 2) * GLITCH_DEFAULTS.loop;
	assert.equal(signalAt({ fade: 0 }, gone).presence, 1);
	assert.ok(Math.abs(signalAt({ fade: 0.4 }, gone).presence - 0.6) < 1e-9);
	assert.ok(signalAt({ fade: 7 }, gone).presence >= 0);
	for (let t = 0; t < GLITCH_DEFAULTS.loop; t += 0.05) assert.equal(signalAt({ fade: 0 }, t).presence, 1);
});

test('the glitch is a low shimmer while it holds, hardest as it breaks and as it returns, quiet while gone', () => {
	const calm = burstAt(0.22);
	assert.ok(calm > 0.05 && calm < 0.3, `${calm}`);
	assert.ok(burstAt(0.14) > calm + 0.3, 'the first hiccup');
	assert.ok(burstAt(0.31) > calm + 0.3, 'the second');
	assert.ok(burstAt(SIGNAL.gone - 0.02) > 0.8, 'breaking up');
	assert.ok(burstAt(SIGNAL.returns + 0.05) > 0.8, 'coming back');
	assert.ok(burstAt((SIGNAL.gone + SIGNAL.returns) / 2 + 0.01) < 0.3, 'gone');
	for (let p = 0; p <= 1; p += 0.001) assert.ok(burstAt(p) >= 0 && burstAt(p) <= 1);
	// the cycle closes: no jump from its end to its start
	assert.ok(Math.abs(burstAt(0) - burstAt(1)) < 0.01);
	// amount scales it, and 0 stills the glitch
	assert.equal(signalAt({ amount: 0 }, 1.3).burst, 0);
	assert.ok(Math.abs(signalAt({ amount: 2, loop: 10 }, 1.4).burst - 2 * burstAt(0.14)) < 1e-9);
});

test('the broken area is where the colour is strong: no grey counts, a strong colour counts whole', () => {
	for (const v of [0, 0.2, 0.5, 0.8, 1]) assert.equal(areaOf(v, v, v), 0);
	assert.equal(areaOf(0.5, 0.5, 0.5 + CHROMA.from), 0);
	assert.equal(areaOf(1, 0, 0.5), 1);
	assert.equal(areaOf(0.1, 0.9, 0.2), 1);
	assert.equal(areaOf(0.2, 0.2, 0.2 + CHROMA.to), 1);
	const part = areaOf(0.4, 0.4, 0.4 + (CHROMA.from + CHROMA.to) / 2);
	assert.ok(part > 0.4 && part < 0.6, `${part}`);
});

test('the still is the photo itself, covering', () => {
	assert.equal(photoGlitchStill({ src: '/img/a b.webp' }), 'center / cover no-repeat url("/img/a b.webp")');
});
