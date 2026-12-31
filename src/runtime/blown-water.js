/**
 * @module @arraypress/effects-astro/blown-water
 *
 * Flat water blown along the top and bottom edges of a frame, with a white
 * glint: a pool lies on each edge, the wind raises bulges on it, a ripe
 * bulge sheds a drop, and drops run downwind with a tail, leave beads
 * behind, pull their smaller neighbours in and swallow them. After a
 * Processing sketch shared with the owner (docs/credits.md).
 *
 * The water is a small simulation in plain JavaScript (`createWater`),
 * stepped by the second and seeded, so the same settings always give the
 * same water. The drawing is on the GPU: every body is a soft sprite added
 * into a field at half size, the field is blurred a little (so shapes meet
 * in fillets), and where it passes a threshold there is water. The glint
 * runs just inside an edge that faces the light.
 *
 * Nothing reaches further than `reach` from either edge, so the middle is
 * always clear for copy: it needs no `quiet` area and takes no pointer.
 *
 * Opaque: it paints its `background` everywhere. Without WebGL nothing is
 * drawn; with prefers-reduced-motion it is one still frame, the water
 * already on screen.
 */

import { createStage } from './stage.js';
import { createProgram, bindTriangle, VERTEX } from './gl.js';
import { createFeedback } from './feedback.js';
import { gnoise } from './hash-noise.js';
import { seededRandom } from './random.js';
import { parseColor, toHex } from './color.js';
import { watchColors } from './mount.js';

/**
 * @typedef {'both' | 'top' | 'bottom'} WaterEdges
 *
 * @typedef {object} BlownWaterConfig
 * @property {string} [color='#ff4fcb'] The water, a CSS hex colour.
 * @property {string} [background='#000000'] The ground, painted everywhere.
 * @property {string | false} [glint='#ffffff'] The glint's colour; false for none.
 * @property {WaterEdges} [edges='both'] The edges that carry water.
 * @property {number} [flow=0.55] How much water, 0–1: bulges, splashes and the drops' size.
 * @property {number} [wind=0.22] How hard it blows, 0–1.
 * @property {number} [reach=0.23] The furthest the water comes from its edge, a share of the height, 0.08–0.45.
 * @property {number} [scale=1] The size of everything: drops, pools and glint.
 * @property {number} [light=45] Where the light stands, degrees: 0 from the right, 90 from above.
 * @property {boolean} [flip=false] Blows right to left.
 * @property {number} [seed=0] Which water, so two canvases differ.
 * @property {number} [speed=1] Plays it faster or slower; 0 for one still frame.
 *
 * @typedef {object} Drop
 * @property {number} edge 0 for the top, 1 for the bottom.
 * @property {number} x Its head, from the frame's left.
 * @property {number} d Its head, from its own edge.
 * @property {number} vx Its speed downwind, a second.
 * @property {number} vd Its speed inward, a second.
 * @property {number} r Its radius.
 * @property {number} show The radius drawn, which eases to `r` so a merge swells instead of popping.
 * @property {number} birth The radius it was born with: the spacing of its tail's lumps.
 * @property {number} limit The furthest from the edge it wanders.
 * @property {number} phase Its own timing.
 * @property {number} fly Seconds left in which nothing swallows it.
 * @property {number} bead How far to the next bead it leaves.
 * @property {number} dry Seconds a small drop takes to dry.
 * @property {boolean} eaten Swallowed: its body shrinks away.
 * @property {boolean} dead Gone.
 * @property {number} len Its tail's length.
 * @property {number} laid How far it has come.
 * @property {number[]} path Where it has been, x and d in turn, oldest first.
 *
 * @typedef {object} Pool
 * @property {number} edge 0 for the top, 1 for the bottom.
 * @property {Float32Array} h Its height at each column.
 * @property {{ x: number, amp: number, sigma: number, age: number, ripe: number, r: number }[]} bulges Bulges growing on it.
 * @property {number} leak What is owed towards the next bulge.
 * @property {number} splash What is owed towards the next splash.
 *
 * @typedef {object} Water
 * @property {number} width The frame's width, in the simulation's units.
 * @property {number} height The frame's height, in the simulation's units (`WATER_HEIGHT` at scale 1).
 * @property {Drop[]} drops The drops.
 * @property {Pool[]} pools The pools, one an edge.
 * @property {(dt: number) => void} step Moves the water on by some seconds.
 */

/** The settings' defaults. */
export const WATER_DEFAULTS = {
	color: '#ff4fcb',
	background: '#000000',
	glint: /** @type {string | false} */ ('#ffffff'),
	edges: /** @type {WaterEdges} */ ('both'),
	flow: 0.55,
	wind: 0.22,
	reach: 0.23,
	scale: 1,
	light: 45,
	flip: false,
	seed: 0,
};

/** The frame's height in the simulation's units at scale 1: every length below is a share of it. */
export const WATER_HEIGHT = 1440;
/** The width the sketch's rates were set for: fewer bulges a second in a narrower frame. */
const RATE_WIDTH = 2560;
/** How far a sprite reaches, in radii: neighbours join from further away as it grows. */
const GOO = 3;
/** The field's value at the edge of a lone drop, a `1 / GOO` of the way out along its sprite. */
const THRESHOLD = (1 - 1 / (GOO * GOO)) ** 2;
/** A pool's column, and how far upwind of the frame the pools start, so water always blows in from outside. */
const COLUMN = 8;
const MARGIN = 700;
/** The softness of a pool's edge, the seconds it takes to settle, its surface tension, and the size of its bulges. */
const GLUE = 120;
const SETTLE = 3.4;
const TENSION = 160;
const BULGE = 1.3;
/** A drop's smallest and largest radius; under `DRIES` it dries up. */
const SMALL = 14;
const LARGE = 46;
const DRIES = 12;
/** The most drops at once. */
export const WATER_DROPS = 260;
/** What a drop loses as it runs, how steeply it heads inward, how it wanders, and how fast it takes up the wind. */
const LOSS = 0.012;
const SLOPE = 0.3;
const WANDER = 0.16;
const RESPONSE = 6;
/** How hard a drop pulls a smaller neighbour in. */
const PULL = 900;
/** How far apart the beads a drop leaves are, and the seconds one lasts. */
const BEADS = 130;
const BEAD_LIFE = 7;
/** A tail: the seconds of its run it holds, its longest (in radii), its width and its lumps, and the spacing of its path. */
const TAIL_SECONDS = 1.6;
const TAIL_RADII = 12;
const TAIL_WIDTH = 0.5;
const TAIL_LUMPS = 0.6;
const PATH_STEP = 6;
/** How far a fast head is drawn out. */
const STRETCH = 0.35;
/** The seconds of water run before the first frame, so it opens with water on screen. */
const WARM = 5;
/** The longest step the simulation takes at once, seconds. */
const STEP = 0.02;
/** The fillet where shapes meet, and the glint's width, depth inside the edge and half angle. */
const FILLET = 5;
const GLINT_WIDTH = 5;
const GLINT_INSET = 6;
/** The blur the glint's depth is read from: small beside its depth, so small drops still get one. */
const GLINT_SOFT = GLINT_INSET * 0.6;
const GLINT_SPREAD = Math.cos((42 * Math.PI) / 180);
/** The field's share of the canvas: it is smooth, so half is plenty. */
const FIELD_SCALE = 0.5;

const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, v));
const lerp = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ t) => a + (b - a) * t;
/** The share of the way something eases in `dt` seconds at a rate. */
const ease = (/** @type {number} */ dt, /** @type {number} */ rate) => 1 - Math.exp(-dt * rate);

/**
 * The settings, filled with the defaults and held to their ranges.
 *
 * @param {BlownWaterConfig} config The settings.
 * @returns {typeof WATER_DEFAULTS & { speed: number }} The settings.
 */
export function waterSettings(config) {
	const o = { ...WATER_DEFAULTS, speed: 1, ...config };
	return { ...o, flow: clamp(o.flow, 0, 1), wind: clamp(o.wind, 0, 1), reach: clamp(o.reach, 0.08, 0.45), scale: clamp(o.scale, 0.25, 4) };
}

/**
 * Makes the water for a frame: the pools and drops, already running (five
 * seconds in). The simulation's unit is a `WATER_HEIGHT`th of the frame's
 * height at scale 1; `d` is always measured from a body's own edge, and the
 * wind blows towards greater `x` (`flip` is only in the drawing).
 *
 * @param {BlownWaterConfig} config The settings.
 * @param {number} aspect The frame's width over its height.
 * @returns {Water} The water.
 */
export function createWater(config, aspect) {
	const o = waterSettings(config);
	const random = seededRandom(o.seed * 9973 + 254);
	const between = (/** @type {number} */ lo, /** @type {number} */ hi) => lo + (hi - lo) * random();
	const height = WATER_HEIGHT / o.scale;
	const width = height * clamp(aspect, 0.1, 10);
	const deepest = Math.max(LARGE * 2, o.reach * height);
	const columns = Math.ceil((width + MARGIN + 100) / COLUMN) + 1;
	const scratch = new Float32Array(columns);
	/** Rates are for the sketch's width, and the margin upwind makes water too. */
	const wide = (width + MARGIN) / RATE_WIDTH;
	let clock = 0;

	/** @type {Drop[]} */
	let drops = [];
	/** @type {Drop[]} */
	let shed = [];
	/** @type {Pool[]} */
	const pools = (o.edges === 'top' ? [0] : o.edges === 'bottom' ? [1] : [0, 1]).map((edge) => ({ edge, h: new Float32Array(columns), bulges: [], leak: 0.5 * edge, splash: 0.5 * edge }));

	/** A slow wander from 0 to `flow`, a drive of its own for each thing it moves. */
	const drive = (/** @type {number} */ at) => o.flow * clamp((gnoise(at * 0.35, o.seed * 1.7 + 0.5) - 0.25) * 2, 0, 1);

	/** @returns {Drop} A drop. */
	const dropOf = (/** @type {number} */ edge, /** @type {number} */ x, /** @type {number} */ d, /** @type {number} */ r, /** @type {number} */ vx, /** @type {number} */ vd, fly = 0) => ({
		edge, x, d, vx, vd, r, show: r, birth: r, fly,
		limit: deepest * between(0.35, 1),
		phase: between(0, 1000),
		bead: BEADS * between(0.4, 1.6),
		dry: BEAD_LIFE * between(0.5, 1.5),
		eaten: false, dead: false, len: 0, laid: 0, path: [],
	});

	/** A pool's height at a place. */
	const heightAt = (/** @type {Pool} */ pool, /** @type {number} */ x) => pool.h[clamp(Math.round((x + MARGIN) / COLUMN), 0, columns - 1)];

	/** Raises (or lowers) a rounded bump on a pool. */
	const bump = (/** @type {Pool} */ pool, /** @type {number} */ x, /** @type {number} */ sigma, /** @type {number} */ amount) => {
		const hi = Math.min(columns - 1, Math.ceil((x + MARGIN + 3 * sigma) / COLUMN));
		for (let i = Math.max(0, Math.floor((x + MARGIN - 3 * sigma) / COLUMN)); i <= hi; i++) {
			const u = (i * COLUMN - MARGIN - x) / sigma;
			pool.h[i] = Math.max(0, pool.h[i] + amount * Math.exp(-0.5 * u * u));
		}
	};

	/** Moves a pool on: it drifts downwind, flattens and settles; bulges grow on it and shed; now and then it splashes. */
	const stepPool = (/** @type {Pool} */ pool, /** @type {number} */ dt, /** @type {number} */ wind, /** @type {number} */ rest, /** @type {number} */ level, /** @type {number} */ splash) => {
		const { h, bulges } = pool;
		const drift = wind * 0.22;
		const shift = (drift * dt) / COLUMN;
		const settle = ease(dt, 1 / SETTLE);
		const spread = Math.min(0.45, (TENSION * dt) / (COLUMN * COLUMN));
		for (let i = 0; i < columns; i++) {
			const s = i - shift;
			const f = Math.floor(s);
			scratch[i] = s < 0 ? rest : lerp(h[f], h[Math.min(columns - 1, f + 1)], s - f);
		}
		for (let i = 0; i < columns; i++) {
			const v = scratch[i] + spread * 0.5 * (scratch[Math.max(0, i - 1)] + scratch[Math.min(columns - 1, i + 1)] - 2 * scratch[i]);
			h[i] = lerp(v, rest, settle);
		}

		pool.leak += (1 + 5.5 * level) * wide * dt;
		while (pool.leak >= 1) {
			pool.leak -= 1;
			// mostly small, some big, and bigger as more water comes
			const q = random();
			const r = lerp(SMALL, LARGE, clamp(q * q * 0.6 + level * between(0.1, 0.6), 0, 1));
			bulges.push({ x: between(-MARGIN, width), r, sigma: r * between(1.6, 3.4) * BULGE, amp: r * between(1.4, 2.4) * BULGE, ripe: between(0.35, 0.8), age: 0 });
		}
		for (let i = bulges.length - 1; i >= 0; i--) {
			const b = bulges[i];
			b.age += dt;
			b.x += drift * dt;
			bump(pool, b.x, b.sigma, (b.amp * dt) / b.ripe);
			if (b.age < b.ripe) continue;
			bulges.splice(i, 1);
			if (drops.length >= WATER_DROPS) continue;
			drops.push(dropOf(pool.edge, b.x, Math.max(0, heightAt(pool, b.x) - b.r * 0.4), b.r, wind * 0.4, between(50, 110) * (0.6 + level)));
			bump(pool, b.x, b.sigma * 0.7, -b.amp * 0.45);
		}

		pool.splash += (0.15 + 4.2 * splash) * wide * dt;
		while (pool.splash >= 1) {
			pool.splash -= 1;
			const x = between(-MARGIN, width);
			const d = heightAt(pool, x);
			const n = Math.round(between(5, 9) + 8 * level);
			for (let k = 0; k < n && drops.length < WATER_DROPS; k++) {
				const q = random();
				const turn = between(0.1, 1.25);
				const fast = between(150, 900) * (0.5 + 0.7 * level) * (0.4 + o.wind);
				drops.push(dropOf(pool.edge, x + between(-15, 15), d, lerp(4, DRIES * 1.25, q * q), Math.cos(turn) * fast, Math.sin(turn) * fast, 0.4));
			}
		}
	};

	/** Moves a drop on: it takes up the wind in surges, wanders, loses water, lays its path and leaves beads. */
	const stepDrop = (/** @type {Drop} */ p, /** @type {number} */ dt, /** @type {number} */ wind) => {
		p.show = lerp(p.show, p.r, ease(dt, 7));
		p.fly = Math.max(0, p.fly - dt);
		if (p.eaten) p.r *= Math.exp(-dt * 9);
		const t = clock + p.phase;
		// two unrelated sines: it surges, and never stops
		const slip = 0.5 + 0.25 * (Math.sin(t * 1.7) + Math.sin(t * 2.9 + 1.3));
		const target = wind * (0.25 + (1.1 * p.r) / LARGE) * (0.55 + 0.8 * slip * slip) * clamp(p.r / (DRIES * 1.6), 0.6, 1);
		const k = ease(dt, RESPONSE);
		p.vx = lerp(p.vx, target, k);
		// it levels off before its limit, and a faster one needs a longer run-in
		const room = clamp((p.limit - p.r - p.d) / Math.max(90, p.vx * 0.35), -0.6, 1);
		const wander = WANDER * (Math.sin(t * 2.3) + 0.6 * Math.sin(t * 4.1 + 0.7));
		p.vd = lerp(p.vd, p.vx * (SLOPE * room + wander), k);
		const left = deepest - p.r - p.d;
		if (left < 30) p.vd = Math.min(p.vd, (p.vd * left) / 30);

		p.x += p.vx * dt;
		// a splash thrown straight in is stopped at the limit
		p.d = Math.min(p.d + p.vd * dt, Math.max(0, deepest - p.r));
		const moved = Math.hypot(p.vx, p.vd) * dt;
		// the loss grows with size, so a bead still gets a real run out of its water
		p.r -= moved * LOSS * clamp(p.r / (LARGE * 0.5), 0.12, 1.5);
		if (p.r < DRIES) p.r -= (DRIES / p.dry) * dt;
		if (p.r < 1.2) {
			p.dead = true;
			return;
		}

		const { path } = p;
		const n = path.length;
		if (!n || Math.hypot(path[n - 2] - p.x, path[n - 1] - p.d) > PATH_STEP) path.push(p.x, p.d);
		p.laid += moved;
		p.len += moved;
		const most = Math.min(TAIL_RADII * p.show, (moved / Math.max(dt, 1e-4)) * TAIL_SECONDS);
		if (p.len > most) p.len = lerp(p.len, most, ease(dt, 12));
		const spare = path.length / 2 - Math.ceil(p.len / PATH_STEP + 8);
		if (spare > 16) path.splice(0, spare * 2);

		p.bead -= moved;
		if (p.bead < 0 && !p.eaten && p.r > DRIES && drops.length + shed.length < WATER_DROPS) {
			p.bead = BEADS * between(0.4, 1.6);
			const r = Math.min(DRIES * 0.95, p.r * between(0.2, 0.45));
			// already moving with the water it came from
			shed.push(dropOf(p.edge, p.x - p.r * 2.2, clamp(p.d - (p.vd / Math.max(1, p.vx)) * p.r * 2.2 + between(-3, 3), 0, deepest - r), r, p.vx * 0.6, p.vd * 0.6));
			p.r = Math.cbrt(Math.max(0, p.r ** 3 - r ** 3));
		}
	};

	/** Bigger drops pull smaller neighbours in, then swallow them; no water is lost. */
	const gather = (/** @type {number} */ dt) => {
		for (const a of drops) {
			if (a.dead || a.eaten || a.fly > 0) continue;
			for (const b of drops) {
				if (b === a || b.edge !== a.edge || b.r > a.r || b.dead || b.eaten || b.fly > 0) continue;
				const dx = a.x - b.x;
				const range = (a.r + b.r) * 2.5;
				if (dx > range || dx < -range) continue;
				const dd = a.d - b.d;
				const q = dx * dx + dd * dd;
				if (q > range * range) continue;
				const mouth = a.r + b.r * 0.3; // mostly inside, so the swallow is hidden
				if (q > mouth * mouth) {
					const pull = (PULL * dt) / Math.sqrt(q);
					b.vx += dx * pull;
					b.vd += dd * pull;
				} else {
					a.r = Math.min(LARGE * 1.3, Math.cbrt(a.r ** 3 + b.r ** 3));
					b.eaten = true;
				}
			}
		}
	};

	/** @type {Water} */
	const water = {
		width,
		height,
		drops,
		pools,
		step(seconds) {
			const steps = Math.ceil(seconds / STEP - 1e-9);
			for (let s = 0; s < steps; s++) {
				const dt = seconds / steps;
				clock += dt;
				const level = drive(clock * 2);
				const splash = drive(clock * 2 + 100);
				const wind = o.wind * (400 + 5600 * drive(clock + 200));
				const rest = 12 + 20 * drive(clock * 0.5 + 300);
				for (const pool of pools) stepPool(pool, dt, wind, rest, level, splash);
				for (const p of drops) stepDrop(p, dt, wind);
				if (shed.length) drops.push(...shed);
				shed = [];
				gather(dt);
				if (drops.some((p) => p.dead || p.x - p.len - p.r * 3 > width)) water.drops = drops = drops.filter((p) => !p.dead && p.x - p.len - p.r * 3 <= width);
			}
		},
	};
	water.step(WARM);
	return water;
}

/**
 * A drop's body as slices from its head back to its tail's tip: at each, the
 * place, the way the body runs (back along its path) and its half width. A
 * drop that has not moved yet comes out round.
 *
 * @param {Drop} p The drop.
 * @param {number} slices How many.
 * @param {(x: number, d: number, dx: number, dd: number, w: number, i: number) => void} each Hears each slice.
 */
export function bodyOf(p, slices, each) {
	const R = p.show;
	const total = p.len + R; // the tip sits a radius past the tail
	const { path } = p;
	const speed = Math.hypot(p.vx, p.vd);
	let dx = speed > 1 ? -p.vx / speed : -1;
	let dd = speed > 1 ? -p.vd / speed : 0;
	let at = path.length - 2; // the path's point behind where the walk is
	let x = p.x;
	let d = p.d;
	let walked = 0;
	for (let i = 0; i <= slices; i++) {
		const u = total * (1 - (1 - i / slices) ** 1.6); // finer at the tip
		while (walked < u) {
			const need = u - walked;
			if (at < 0 || walked >= p.len) {
				x += dx * need;
				d += dd * need;
				break;
			}
			const gx = path[at] - x;
			const gd = path[at + 1] - d;
			const g = Math.hypot(gx, gd);
			if (g < 0.01) {
				at -= 2;
				continue;
			}
			// it turns gradually, so the body's sides stay smooth
			const go = Math.min(g, need);
			const k = Math.min(1, go / (R * 0.5 + 4));
			dx = lerp(dx, gx / g, k);
			dd = lerp(dd, gd / g, k);
			const m = Math.max(0.001, Math.hypot(dx, dd));
			dx /= m;
			dd /= m;
			x += (gx / g) * go;
			d += (gd / g) * go;
			walked += go;
			if (go >= g) at -= 2;
		}
		walked = u;
		const f = u / total;
		let neck = clamp(1 - u / (R * 5), 0, 1);
		neck = neck * neck * (3 - 2 * neck);
		// the lumps stay where they are while the body slides over them
		const lumps = 1 + TAIL_LUMPS * 0.5 * (1 - neck) * Math.sin((p.laid - u) / (p.birth * 1.3) + p.phase);
		each(x, d, dx, dd, R * lerp(TAIL_WIDTH, 1, neck) * Math.sqrt(Math.max(0, 1 - f * f)) * lumps, i);
	}
}

/** How far a drop's head is drawn out by its speed, in radii. */
const headOf = (/** @type {Drop} */ p) => 1 + STRETCH * Math.min(1, Math.hypot(p.vx, p.vd) / (30 + 10 * p.show));

/** Floats a corner carries: where it is, then its place across the sprite (`u` forward, `v` and `w` across: `v / w`). */
const FLOATS = 5;

/**
 * What the shaders are told, whichever GPU API draws (./blown-water.gpu.js): the floats a corner of `waterMesh` carries,
 * the field's share of the canvas and its value at the water's edge, the fillet where shapes meet, and the glint's width, its
 * depth inside the edge, the blur that depth is read from (lengths in the simulation's units) and how squarely an edge has to face the light.
 */
export const WATER_DRAWING = { floats: FLOATS, fieldScale: FIELD_SCALE, threshold: THRESHOLD, fillet: FILLET, glintWidth: GLINT_WIDTH, glintInset: GLINT_INSET, glintSoft: GLINT_SOFT, glintSpread: GLINT_SPREAD };

/**
 * Writes the water's geometry: triangles whose corners say where on the
 * soft sprite they are, so the shader can add each body into the field.
 *
 * @param {Water} water The water.
 * @param {(size: number) => Float32Array} room Gives an array of at least that many floats, keeping what is written.
 * @param {number} fine The simulation's units a canvas pixel covers: bodies far smaller take fewer slices.
 * @returns {number} How many corners were written.
 */
export function waterMesh(water, room, fine = 1) {
	let out = room(4096);
	let n = 0;
	/** One corner. */
	const put = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ u, /** @type {number} */ v, /** @type {number} */ w) => {
		if (n + FLOATS > out.length) out = room(out.length * 2);
		out[n++] = x;
		out[n++] = y;
		out[n++] = u;
		out[n++] = v;
		out[n++] = w;
	};

	// Pools: solid to a core inside the height, then the sprite's falloff centred there, so the threshold lands at the height.
	const core = (GLUE * 2) / GOO;
	const span = GLUE * 2;
	for (const { edge, h } of water.pools) {
		const y = (/** @type {number} */ d) => (edge ? water.height - d : d);
		for (let i = Math.floor(MARGIN / COLUMN) - 1; i < h.length - 1; i++) {
			const x0 = i * COLUMN - MARGIN;
			const x1 = x0 + COLUMN;
			if (x0 > water.width) break;
			const a = h[i] - core;
			const b = h[i + 1] - core;
			for (const [d0, d1, v] of [[-span * 2, 0, 0], [0, span, 1]]) {
				const from = v ? [a, b] : [d0, d0];
				const to = v ? [a + d1, b + d1] : [a, b];
				put(x0, y(from[0]), 0, 0, 1);
				put(x1, y(from[1]), 0, 0, 1);
				put(x1, y(to[1]), 0, v, 1);
				put(x0, y(from[0]), 0, 0, 1);
				put(x1, y(to[1]), 0, v, 1);
				put(x0, y(to[0]), 0, v, 1);
			}
		}
	}

	for (const p of water.drops) {
		if (p.x + p.show * GOO * 2 < 0) continue;
		const side = p.edge ? -1 : 1;
		const flat = (/** @type {number} */ d) => (p.edge ? water.height - d : d);
		const slices = clamp(Math.round((p.len + p.show * 2) / (5 * fine)), 8, 36);
		let px = 0;
		let py = 0;
		let nx = 0;
		let ny = 0;
		let pw = 0;
		bodyOf(p, slices, (x, d, dx, dd, w, i) => {
			const W = Math.max(0.01, GOO * w);
			const y = flat(d);
			const mx = -dd * side * W;
			const my = dx * W;
			if (i === 0) {
				// the front half of a round sprite, drawn out with speed
				const L = GOO * p.show * headOf(p);
				const fx = -dx * L;
				const fy = -dd * side * L;
				put(x + mx, y + my, 0, 1, 1);
				put(x + mx + fx, y + my + fy, 1, 1, 1);
				put(x - mx + fx, y - my + fy, 1, -1, 1);
				put(x + mx, y + my, 0, 1, 1);
				put(x - mx + fx, y - my + fy, 1, -1, 1);
				put(x - mx, y - my, 0, -1, 1);
			} else {
				// v over w is exact across a slice whose ends differ in width
				put(px + nx, py + ny, 0, pw, pw);
				put(x + mx, y + my, 0, W, W);
				put(x - mx, y - my, 0, -W, W);
				put(px + nx, py + ny, 0, pw, pw);
				put(x - mx, y - my, 0, -W, W);
				put(px - nx, py - ny, 0, -pw, pw);
			}
			px = x;
			py = y;
			nx = mx;
			ny = my;
			pw = W;
		});
	}
	return n / FLOATS;
}

/** The field's shaders: a corner's place on the sprite, and the sprite, (1 − s²)². */
const FIELD_VERTEX = `
precision highp float;
attribute vec2 p;
attribute vec3 k;
uniform vec2 uFrame;
uniform float uFlip;
varying vec3 vK;
void main() {
	vK = k;
	vec2 q = p / uFrame * 2.0 - 1.0;
	gl_Position = vec4(q.x * uFlip, -q.y, 0.0, 1.0);
}
`;
const FIELD_FRAGMENT = `
precision highp float;
varying vec3 vK;
void main() {
	float v = vK.y / max(vK.z, 0.0001);
	float s = max(0.0, 1.0 - vK.x * vK.x - v * v);
	gl_FragColor = vec4(s * s);
}
`;

/** The field at a place, no more than full (bytes stop there by themselves, half floats don't). */
const BLUR = `
precision highp float;
uniform sampler2D uField;
uniform vec2 uTap;
uniform float uSoft;
varying vec2 vUv;
// one direction of a small Gaussian blur, its sigma two taps: of the field (red), or of the shape (green), the field kept
float at(vec2 o) { vec2 c = texture2D(uField, vUv + o).rg; return min(1.0, mix(c.r, c.g, uSoft)); }
void main() {
	float c = at(vec2(0.0)) * 0.2042;
	c += (at(uTap) + at(-uTap)) * 0.1802;
	c += (at(uTap * 2.0) + at(uTap * -2.0)) * 0.1238;
	c += (at(uTap * 3.0) + at(uTap * -3.0)) * 0.0663;
	c += (at(uTap * 4.0) + at(uTap * -4.0)) * 0.0276;
	gl_FragColor = vec4(mix(c, texture2D(uField, vUv).r, uSoft), c, 0.0, 1.0);
}
`;

/** How far a place is inside the water, px: the field over the threshold by its slope. */
const GLSL_DEPTH = `
uniform sampler2D uField;
uniform vec2 uTexel;
uniform float uThreshold;
float field(vec2 uv) { return texture2D(uField, uv).r; }
float depthAt(vec2 uv, vec2 size) {
	vec2 g = vec2(field(uv + vec2(uTexel.x, 0.0)) - field(uv - vec2(uTexel.x, 0.0)), field(uv + vec2(0.0, uTexel.y)) - field(uv - vec2(0.0, uTexel.y)));
	return (field(uv) - uThreshold) / max(length(g * 0.5 / (uTexel * size)), 0.0006);
}
`;

/** The finished shape, beside its field, for the glint's own blur. */
const SHAPE = `
precision highp float;
varying vec2 vUv;
${GLSL_DEPTH}
void main() { gl_FragColor = vec4(field(vUv), clamp(depthAt(vUv, 1.0 / uTexel) + 0.5, 0.0, 1.0), 0.0, 1.0); }
`;

/** The water, and the glint a set depth inside an edge that faces the light: the blurred shape says how deep, and which way the edge faces. */
const FRAGMENT = `
precision highp float;
uniform vec2 uRes;
uniform vec3 uColor;
uniform vec3 uBg;
uniform vec3 uGlint;
uniform vec4 uSpec; // toward the light (x, y up), the glint's width and its depth, px
uniform float uSpread;
uniform float uSigma; // the shape's blur, px
${GLSL_DEPTH}
float soft(vec2 uv) { return texture2D(uField, uv).g; }
void main() {
	vec2 uv = gl_FragCoord.xy / uRes;
	float cover = clamp(depthAt(uv, uRes) + 0.5, 0.0, 1.0);
	vec3 water = uColor;
	if (uSpec.z > 0.0 && cover > 0.0) {
		vec2 g = vec2(soft(uv + vec2(uTexel.x, 0.0)) - soft(uv - vec2(uTexel.x, 0.0)), soft(uv + vec2(0.0, uTexel.y)) - soft(uv - vec2(0.0, uTexel.y))) / (uTexel * uRes);
		float facing = dot(-g / max(length(g), 0.0001), uSpec.xy);
		// thickest facing the light, running out to points
		float w = uSpec.z * smoothstep(uSpread, 1.0, facing);
		// the depth inside a straight edge that this much blur gives
		float m = clamp(soft(uv), 0.01, 0.995);
		float depth = uSigma * log(m / (1.0 - m)) / 1.7;
		water = mix(uColor, uGlint, clamp(w * 0.5 - abs(depth - uSpec.w) + 0.5, 0.0, 1.0) * min(1.0, w));
	}
	gl_FragColor = vec4(mix(uBg, water, cover), 1.0);
}
`;

/**
 * A CSS `background` that stands in before the shader starts and without
 * WebGL: the pools, as a flat band along each edge.
 *
 * @param {BlownWaterConfig} config The settings (`color`, `background`, `edges`, `scale`).
 * @returns {string} The CSS background.
 */
export function blownStill(config) {
	const o = waterSettings(config);
	const [color, ground] = [o.color, o.background].map((c) => toHex(parseColor(c)));
	const deep = Math.round(((30 * o.scale) / WATER_HEIGHT) * 1000) / 10;
	const band = (/** @type {string} */ side) => `linear-gradient(to ${side}, ${color} ${deep}%, transparent ${deep}%)`;
	return [o.edges !== 'bottom' && band('bottom'), o.edges !== 'top' && band('top'), ground].filter(Boolean).join(', ');
}

/** The still's whole step, in the simulation's units: about a pixel on a card. */
const STILL_UNIT = 2;

/**
 * The first frame as SVG, for under the canvas: the same water the shader
 * opens on, its pools and its bigger drops drawn as flat shapes (they don't
 * run together as the shader's do, and carry no glint). A few kilobytes.
 *
 * @param {BlownWaterConfig} config The settings.
 * @param {number} aspect The frame's width over its height.
 * @param {number} [most=22] The most drops drawn, the biggest first.
 * @returns {string} An `<svg>`, sized to fill its box.
 */
export function blownStillSvg(config, aspect, most = 22) {
	const o = waterSettings(config);
	const water = createWater(config, aspect);
	const { width, height } = water;
	/** @typedef {[number, number]} Point */
	const n = (/** @type {number} */ v) => Math.round(v / STILL_UNIT);
	/** Numbers as short as a path takes them: a minus sign parts two by itself. */
	const list = (/** @type {number[]} */ v) => v.map((x, i) => (i && x >= 0 ? ` ${x}` : `${x}`)).join('');
	/** An outline by whole steps from its first point, every one the same way round, so shapes that overlap in the one path join. */
	const outline = (/** @type {Point[]} */ points, /** @type {number[]} */ nose = []) => {
		let area = 0;
		points.forEach(([x, y], i) => {
			const [u, v] = points[(i + 1) % points.length];
			area += x * v - u * y;
		});
		if (area < 0) points.reverse();
		let [px, py] = [n(points[0][0]), n(points[0][1])];
		const [sx, sy] = [px, py];
		const steps = [];
		for (const [x, y] of points.slice(1)) {
			if (n(x) === px && n(y) === py) continue;
			steps.push(n(x) - px, n(y) - py);
			[px, py] = [n(x), n(y)];
		}
		const round = nose.length && nose[0] > 0 && nose[1] > 0 ? `a${list([...nose, 0, area < 0 ? 1 : 0, sx - px, sy - py])}` : '';
		return `M${list([sx, sy])}l${list(steps)}${round}z`;
	};
	let path = '';
	for (const { edge, h } of water.pools) {
		const y = (/** @type {number} */ d) => (edge ? height - d : d);
		/** @type {Point[]} */
		const points = [[0, y(0)]];
		for (let i = 0; i <= 14; i++) points.push([(width * i) / 14, y(h[Math.min(h.length - 1, Math.round(((width * i) / 14 + MARGIN) / COLUMN))])]);
		path += outline([...points, [width, y(0)]]);
	}
	const seen = water.drops.filter((p) => p.x > -p.show && p.x - p.len < width && p.show > 4).sort((a, b) => b.show - a.show).slice(0, most);
	for (const p of seen) {
		const side = p.edge ? -1 : 1;
		/** @type {Point[]} */
		const one = [];
		/** @type {Point[]} */
		const other = [];
		/** @type {number[]} */
		let nose = [];
		bodyOf(p, 8, (x, d, dx, dd, w, i) => {
			const y = p.edge ? height - d : d;
			if (i === 0) nose = [n(p.show * headOf(p)), n(p.show), Math.round((Math.atan2(dd * side, dx) * 180) / Math.PI)];
			one.push([x - dd * side * w, y + dx * w]);
			other.push([x + dd * side * w, y - dx * w]);
		});
		path += outline([...one, ...other.reverse()], nose);
	}
	const turn = o.flip ? ` transform="matrix(-1 0 0 1 ${n(width)} 0)"` : '';
	return `<svg viewBox="0 0 ${n(width)} ${n(height)}" preserveAspectRatio="none" width="100%" height="100%" aria-hidden="true"><path fill="${toHex(parseColor(o.color))}"${turn} d="${path}"/></svg>`;
}

/**
 * Starts the water on an element: a canvas inside it (its first), at the
 * stage's capped pixel ratio.
 *
 * @param {HTMLElement} el The element.
 * @param {BlownWaterConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function blownWater(el, config) {
	const o = waterSettings(config);
	const rgb = (/** @type {string} */ c) => parseColor(c).slice(0, 3);
	let color = rgb(o.color);
	const ground = rgb(o.background);
	const glint = rgb(o.glint || '#ffffff');
	const turn = (o.light * Math.PI) / 180;
	/** @type {Water | null} */
	let water = null;
	let corners = new Float32Array(16384);
	/** Room for the geometry: a bigger array when it has outgrown this one. */
	const room = (/** @type {number} */ size) => {
		if (size <= corners.length) return corners;
		const more = new Float32Array(size);
		more.set(corners);
		return (corners = more);
	};
	/** @type {ReturnType<typeof createFeedback>} */
	let field = null;
	/** @type {ReturnType<typeof createProgram>} */
	let sprites = null;
	/** @type {ReturnType<typeof createProgram>} */
	let blur = null;
	/** @type {ReturnType<typeof createProgram>} */
	let shape = null;
	/** @type {WebGLBuffer | null} */
	let buffer = null;
	/** @type {WebGLBuffer | undefined} */
	let triangle;

	const { stage, stop } = createStage(el, {
		fragment: FRAGMENT,
		alpha: false,
		still: o.speed <= 0,
		setup({ gl, uniform }) {
			field = createFeedback(gl, { scale: FIELD_SCALE, precise: true });
			sprites = createProgram(gl, FIELD_VERTEX, FIELD_FRAGMENT);
			blur = createProgram(gl, VERTEX, BLUR);
			shape = createProgram(gl, VERTEX, SHAPE);
			buffer = gl.createBuffer();
			if (!field || !sprites || !blur || !shape || !buffer) return false;
			triangle = bindTriangle(gl);
			return undefined;
		},
		resize({ canvas }) {
			field?.resize(canvas.width, canvas.height);
			const aspect = Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight);
			// the same water at another size; new water only for another shape
			if (!water || Math.abs(water.width / water.height / aspect - 1) > 0.02) water = createWater(config, aspect);
		},
		update({ gl, canvas }, _now, dt) {
			if (!water || !field || !sprites || !blur || !shape) return;
			if (dt > 0) water.step(dt * Math.max(0, o.speed));
			const px = canvas.height / water.height;
			const count = waterMesh(water, room, 1 / px);
			const { width, height } = water;
			const pass = sprites;
			field.draw(0, () => {
				gl.useProgram(pass.program);
				gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
				gl.bufferData(gl.ARRAY_BUFFER, corners.subarray(0, count * FLOATS), gl.DYNAMIC_DRAW);
				const k = gl.getAttribLocation(pass.program, 'k');
				gl.enableVertexAttribArray(0);
				gl.vertexAttribPointer(0, 2, gl.FLOAT, false, FLOATS * 4, 0);
				gl.enableVertexAttribArray(k);
				gl.vertexAttribPointer(k, 3, gl.FLOAT, false, FLOATS * 4, 8);
				gl.uniform2f(pass.uniform('uFrame'), width, height);
				gl.uniform1f(pass.uniform('uFlip'), o.flip ? -1 : 1);
				gl.enable(gl.BLEND);
				gl.blendEquation(gl.FUNC_ADD);
				gl.blendFunc(gl.ONE, gl.ONE);
				gl.drawArrays(gl.TRIANGLES, 0, count);
				gl.disable(gl.BLEND);
				gl.disableVertexAttribArray(k);
			});
			const target = field;
			const { width: across, height: down } = target.size();
			/** Draws a pass over the last one, reading it. */
			const over = (/** @type {NonNullable<ReturnType<typeof createProgram>>} */ program, /** @type {() => void} */ set) => {
				const from = target.texture();
				target.draw(0, () => {
					gl.useProgram(program.program);
					bindTriangle(gl, triangle);
					gl.activeTexture(gl.TEXTURE0);
					gl.bindTexture(gl.TEXTURE_2D, from);
					gl.uniform1i(program.uniform('uField'), 0);
					set();
					gl.drawArrays(gl.TRIANGLES, 0, 3);
				});
			};
			/** Blurs the field or the shape both ways, its sigma in the simulation's units (two taps). */
			const soften = (/** @type {number} */ sigma, /** @type {number} */ soft) => {
				const tap = (sigma / 2) * px;
				for (const [x, y] of [[tap / canvas.width, 0], [0, tap / canvas.height]]) {
					over(tools.blur, () => {
						gl.uniform2f(tools.blur.uniform('uTap'), x, y);
						gl.uniform1f(tools.blur.uniform('uSoft'), soft);
					});
				}
			};
			const tools = { blur, shape };
			soften(FILLET, 0); // fillets where shapes meet
			if (!o.glint) return;
			over(tools.shape, () => {
				gl.uniform2f(tools.shape.uniform('uTexel'), 1 / across, 1 / down);
				gl.uniform1f(tools.shape.uniform('uThreshold'), THRESHOLD);
			});
			soften(GLINT_SOFT, 1);
		},
		uniforms({ gl, uniform, canvas }) {
			if (!water || !field) return;
			const px = canvas.height / water.height;
			const size = field.size();
			gl.activeTexture(gl.TEXTURE0);
			gl.bindTexture(gl.TEXTURE_2D, field.texture());
			gl.uniform1i(uniform('uField'), 0);
			gl.uniform2f(uniform('uTexel'), 1 / size.width, 1 / size.height);
			gl.uniform1f(uniform('uThreshold'), THRESHOLD);
			gl.uniform3f(uniform('uColor'), color[0], color[1], color[2]);
			gl.uniform3f(uniform('uBg'), ground[0], ground[1], ground[2]);
			gl.uniform3f(uniform('uGlint'), glint[0], glint[1], glint[2]);
			gl.uniform4f(uniform('uSpec'), Math.cos(turn), Math.sin(turn), o.glint ? Math.max(1.2, GLINT_WIDTH * px) : 0, GLINT_INSET * px);
			gl.uniform1f(uniform('uSigma'), GLINT_SOFT * px);
			gl.uniform1f(uniform('uSpread'), GLINT_SPREAD);
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		if (next.colors?.[0]) color = rgb(next.colors[0]);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		field?.dispose?.();
		unwatch();
	};
}
