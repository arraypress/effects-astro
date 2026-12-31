import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSparks, sparksMesh, sparksStill, sparksStillSvg, sparkColors, streakOf, SPARKS_HEIGHT, SPARKS_MOST } from '../src/runtime/ricochet-sparks.js';

const FLOATS = 7;
/** The geometry of some sparks. */
const meshOf = (field) => {
	let out = new Float32Array(4096);
	const count = sparksMesh(field, (size) => {
		if (size > out.length) { const more = new Float32Array(size); more.set(out); out = more; }
		return out;
	});
	return { count, floats: out.subarray(0, count * FLOATS) };
};
const run = (field, seconds) => { for (let i = 0; i < seconds * 60; i++) field.step(1 / 60); return field; };

test('the same settings give the same sparks; another seed gives others', () => {
	const of = (seed) => meshOf(run(createSparks({ seed }, 0.8), 2)).floats;
	assert.deepEqual(of(3), of(3));
	assert.notDeepEqual(of(3), of(4));
});

test('it opens with sparks in the air, whatever the seed', () => {
	assert.equal(createSparks({}, 0.8).height, SPARKS_HEIGHT);
	for (let seed = 0; seed < 40; seed++) {
		const field = createSparks({ seed, scale: 1.6 }, 0.8);
		assert.ok(field.sparks.filter((p) => p.x > 0 && p.x < field.width).length >= 5, `seed ${seed}`);
	}
});

test('only the edges asked for are struck', () => {
	for (const [edges, y] of [['top', 0], ['bottom', SPARKS_HEIGHT]]) {
		const field = createSparks({ edges, seed: 2 }, 0.8);
		let seen = 0;
		for (let i = 0; i < 300; i++) { field.step(1 / 60); for (const f of field.flashes) { assert.equal(f.y, y); seen++; } }
		assert.ok(seen > 5);
	}
});

test('a beat strikes both edges at once, twice a second at 120', () => {
	const field = createSparks({ seed: 1 }, 0.8);
	let together = 0;
	for (let i = 0; i < 240; i++) {
		field.step(1 / 60);
		const fresh = field.flashes.filter((f) => f.age < 1 / 60);
		if (fresh.some((f) => f.y === 0) && fresh.some((f) => f.y === field.height)) together++;
	}
	assert.ok(together >= 7 && together <= 12, String(together));
	const none = createSparks({ energy: 0 }, 0.8);
	assert.equal(run(none, 2).sparks.length, 0, 'at no energy nothing is struck');
});

test('sparks bounce, burst, skip and lie flat, and stay finite and inside the edges', () => {
	const field = createSparks({ energy: 1, seed: 5 }, 2);
	const did = { bounced: 0, skipped: 0, flat: 0, free: 0 };
	for (let i = 0; i < 1200; i++) {
		field.step(1 / 60);
		if (field.flat > 0.8) did.flat++;
		if (field.flat === 0) did.free++;
		assert.ok(field.sparks.length <= SPARKS_MOST + 400);
		for (const p of field.sparks) {
			assert.ok([p.x, p.y, p.vx, p.vy].every(Number.isFinite));
			assert.ok(p.y >= -60 && p.y <= field.height + 60 && p.x <= field.width + 400);
			if (p.bounces) did.bounced++;
			if (p.skip) did.skipped++;
		}
	}
	for (const [what, n] of Object.entries(did)) assert.ok(n > 0, what);
});

test('a path is only as long as the shutter shows', () => {
	const field = createSparks({ energy: 1, seed: 5 }, 2);
	for (let i = 0; i < 400; i++) { field.step(1 / 60); for (const p of field.sparks) assert.ok(p.path.length <= 280); }
});

test('a streak runs from its head back to where the shutter opened', () => {
	const field = createSparks({ seed: 3 }, 0.8);
	const p = field.sparks.find((s) => s.age > field.open && s.age < s.life);
	const line = streakOf(field, p);
	assert.deepEqual(line.slice(0, 2), [p.x, p.y]);
	assert.equal(line[2], 1);
	assert.ok(line.at(-1) < 1e-6);
	for (let i = 5; i < line.length; i += 3) assert.ok(line[i] < line[i - 3], 'older further back');
	assert.deepEqual(streakOf(field, { ...p, path: [0, 0, field.clock - 1] }), [], 'nothing left to show');
});

test('a stalled page moves the sparks on in small steps, not one leap', () => {
	const field = createSparks({ seed: 2 }, 0.8);
	field.step(1);
	assert.ok(field.sparks.length > 0 && field.sparks.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
});

test('the geometry is whole triangles of finite numbers, its strength 0 to 1', () => {
	const { count, floats } = meshOf(run(createSparks({ seed: 6 }, 0.8), 1));
	assert.ok(count > 0);
	assert.equal(count % 3, 0);
	assert.ok(floats.every(Number.isFinite));
	for (let i = 0; i < floats.length; i += FLOATS) {
		assert.ok(floats[i + 6] >= 0 && floats[i + 6] <= 1.0001, 'light');
		assert.ok(Math.abs(floats[i + 3]) <= floats[i + 4] * 1.0001, 'across, no further than its own width');
	}
});

test('light on a dark ground and ink on a light one', () => {
	const sum = (c) => c[0] + c[1] + c[2];
	const dark = sparkColors({ color: '#ff4fcb' });
	assert.equal(dark.ink, false);
	assert.ok(sum(dark.hot) > sum(dark.warm) && sum(dark.warm) > sum(dark.cool) && sum(dark.cool) > sum(dark.spent), 'cools from white');
	for (const background of ['#f4f3ef', '#c8ff00', '#f1edff']) {
		const ink = sparkColors({ color: '#5b35f5', background });
		assert.equal(ink.ink, true);
		assert.ok(sum(ink.hot) < sum(ink.cool) && sum(ink.cool) < sum(ink.spent), 'and fades into the paper');
	}
	assert.equal(sparkColors({ background: '#0038ff' }).ink, false);
	assert.deepEqual(sparkColors({ hot: '#ffffff' }).hot, [1, 1, 1]);
});

test('stills: a CSS glow an edge with no picture in it, and a small SVG', () => {
	const css = sparksStill({ color: '#f0c', background: '#000' });
	assert.doesNotMatch(css, /url\(|data:/);
	assert.equal(css.match(/linear-gradient/g).length, 2);
	assert.equal(sparksStill({ edges: 'top' }).match(/linear-gradient/g).length, 1);
	for (let seed = 0; seed < 40; seed++) {
		const svg = sparksStillSvg({ color: '#c8ff00', scale: 1.6, seed }, 0.8, 80);
		assert.match(svg, /^<svg viewBox="0 0 360 450"/);
		assert.match(svg, /stroke="#c8ff00"/, `seed ${seed}`);
		assert.doesNotMatch(svg, /NaN|Infinity|style=/);
		assert.ok(svg.length < 2400, String(svg.length));
	}
	assert.match(sparksStillSvg({ flip: true }, 0.8), /transform="matrix\(-1/);
});
