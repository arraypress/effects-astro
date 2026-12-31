/**
 * @module @arraypress/effects-astro/ricochet-sparks
 *
 * Sparks struck off the top and bottom edges of a frame: something hits an
 * edge at a grazing angle, flashes, throws a cone of sparks forward and skips
 * along to strike again, weaker each time. The sparks take up the wind, fall,
 * bounce, now and then burst into smaller ones, and cool from white to the
 * colour asked for; when it plays hard they lie down into long flat streams.
 * After a Processing sketch shared with the owner (docs/credits.md).
 *
 * The sparks are a small simulation in plain JavaScript (`createSparks`),
 * stepped by the second and seeded, so the same settings always give the
 * same sparks. The drawing is on the GPU: each spark is one ribbon along the
 * path it covered in the last few hundredths of a second, as a long exposure
 * would show it, carrying a wide dim glow and a thin hot core. On a dark
 * ground they add up as light; on a light one they are laid over it as ink.
 *
 * Nothing shows further than `reach` from its edge, so the middle is always
 * clear for copy: it needs no `quiet` area and takes no pointer.
 *
 * Opaque: it paints its `background` everywhere. Without WebGPU nothing is
 * drawn; with prefers-reduced-motion it is one still frame, sparks in flight.
 */

import { createStage } from './stage.js';
import { createPass } from './pass.js';
import { vertexBuffer } from './gpu.js';
import { parseColor, toHex } from './color.js';
import { watchColors } from './mount.js';
import { gnoise } from './hash-noise.js';
import { seededRandom } from './random.js';

/**
 * @typedef {'both' | 'top' | 'bottom'} SparkEdges
 *
 * @typedef {object} RicochetSparksConfig
 * @property {string} [color='#ff4fcb'] What the sparks cool to and glow in, a CSS hex colour.
 * @property {string} [background='#000000'] The ground, painted everywhere.
 * @property {string} [hot] A fresh spark's colour. Default the sparks' own nearly white, or on a light ground a deeper one.
 * @property {SparkEdges} [edges='both'] The edges that are struck.
 * @property {number} [energy=0.9] How hard it plays, 0–1: strikes, wind, and how often the sparks lie flat.
 * @property {number} [beat=120] Beats a minute on which every edge is struck at once; 0 for none.
 * @property {number} [reach=0.24] The furthest a spark shows from its edge, a share of the height, 0.08–0.45.
 * @property {number} [glow=0.3] How strong the glow round each spark is, 0–1.
 * @property {number} [scale=1] The size of everything: sparks, flashes and leaps.
 * @property {boolean} [flip=false] Flies right to left.
 * @property {number} [seed=0] Which sparks, so two canvases differ.
 * @property {number} [speed=1] Plays it faster or slower; 0 for one still frame.
 *
 * @typedef {object} Spark
 * @property {number} x Where it is, from the frame's left.
 * @property {number} y Where it is, from the frame's top.
 * @property {number} vx Its speed across, a second.
 * @property {number} vy Its speed down, a second.
 * @property {number} life Seconds it burns for.
 * @property {number} age Seconds since it was struck; past its life, its streak runs out behind it.
 * @property {number} width Its thickness, about 1.
 * @property {number} bright Its brightness, 0–1.
 * @property {number} lane How deep it levels out when the sparks lie flat.
 * @property {boolean} ember A slow, dim one that starts out cool.
 * @property {boolean} forks It will burst part way.
 * @property {number} bounces Times it has come off an edge.
 * @property {Skip | null} skip For what struck the edge: where it comes down next.
 * @property {number[]} path Where it has been: x, y and when, in turn, oldest first.
 *
 * @typedef {object} Skip
 * @property {number} edge The edge it runs along: 0 top, 1 bottom.
 * @property {number} left How many more times it strikes.
 * @property {number} power How hard the next strike is, 0–1.
 * @property {number} pull What brings it back to the edge in time.
 *
 * @typedef {object} Flash
 * @property {number} x Where it is, from the frame's left.
 * @property {number} y Its edge.
 * @property {number} power How hard the strike was, 0–1.
 * @property {number} age Seconds since.
 *
 * @typedef {object} Sparks
 * @property {number} width The frame's width, in the simulation's units.
 * @property {number} height The frame's height, in the simulation's units (`SPARKS_HEIGHT` at scale 1).
 * @property {number} depth The furthest a spark shows from its edge.
 * @property {Spark[]} sparks The sparks.
 * @property {Flash[]} flashes The flashes.
 * @property {number} clock Seconds run.
 * @property {number} open Seconds of its path each spark shows, as a shutter left open would.
 * @property {number} flat How flat the sparks lie, 0–1.
 * @property {(dt: number) => void} step Moves the sparks on by some seconds.
 */

/** The settings' defaults. */
export const SPARKS_DEFAULTS = {
	color: '#ff4fcb',
	background: '#000000',
	hot: /** @type {string | undefined} */ (undefined),
	edges: /** @type {SparkEdges} */ ('both'),
	energy: 0.9,
	beat: 120,
	reach: 0.24,
	glow: 0.3,
	scale: 1,
	flip: false,
	seed: 0,
};

/** The frame's height in the simulation's units at scale 1: every length below is a share of it. */
export const SPARKS_HEIGHT = 1440;
/** The width the sketch's rates were set for: fewer strikes a second in a narrower frame. */
const RATE_WIDTH = 2560;
/** How far upwind of the frame strikes start, so sparks always fly in from outside. */
const MARGIN = 700;
/** The most sparks at once. */
export const SPARKS_MOST = 2400;

/** A strike: the sparks a full one throws, their spread and their angle off the edge (radians). */
const COUNT = 44;
const CONE = (17 * Math.PI) / 180;
const ANGLES = [(8 * Math.PI) / 180, (38 * Math.PI) / 180];
/** What struck it: how many more times it lands, how far apart, its speed between, and the power kept at each. */
const SKIPS = 3;
const LEAP = [260, 760];
const LEAP_SPEED = [1500, 2600];
const KEPT = 0.72;
/** Strikes a second an edge, at rest and at full level, and the wind, units a second. */
const RATE = [1.5, 7];
const WIND = [150, 2600];
/** The level at which sparks begin to lie flat, and how much more lays them all the way. */
const FLAT_FROM = 20 / 43;
const FLAT_OVER = 20 / 43;

/** A spark: its speed, its life in seconds, the drag of the moving air, its fall, and what a bounce keeps. */
const SPEED = [500, 3400];
const LIFE = [0.22, 0.95];
const DRAG = 2.6;
const GRAVITY = 1100;
const BOUNCE = 0.45;
const BOUNCES = 3;
/** The chance that one bursts part way, and that one is a slow dim ember. */
const FORKS = 0.12;
const EMBERS = 0.15;
/** The steepest a spark runs when it lies flat, and how fast it gets there. */
const FLAT_SLOPE = 0.07;
const FLAT_RATE = 14;
/** The seconds of its path a spark shows, flying free and lying flat. */
const SHUTTER = [0.04, 0.11];

/** The beat: how fast its level falls away, the average it has to rise over, by how much, and the shortest gap between two, seconds. */
const BEAT_FALL = 0.07;
const BEAT_AVERAGE = 0.25;
const BEAT_RISE = 0.18;
const BEAT_GAP = 0.09;

/** Half widths: a spark's glow and its core, and a strike's flash, whose core is a share of it. */
const GLOW_WIDTH = 20;
const CORE_WIDTH = 3.2;
const FLASH = 150;
const FLASH_CORE = 0.3;
const FLASH_GLOW = 0.43;
/** Light round a spark is a smudge round a line of ink: on a light ground this much of the glow is left, and the lines are this much thicker. */
const INK_GLOW = 0.25;
const INK_WIDTH = 1.35;
/** The seconds a flash lasts. */
const FLASH_LIFE = 0.09;

/** The longest step the simulation takes at once, seconds. */
const STEP = 0.004;
/** The seconds run before the first frame: it opens just after a beat, with a burst in the air. */
const WARM = 1.1;

const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, v));
const lerp = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ t) => a + (b - a) * t;

/**
 * The settings, filled with the defaults and held to their ranges.
 *
 * @param {RicochetSparksConfig} config The settings.
 * @returns {typeof SPARKS_DEFAULTS & { speed: number }} The settings.
 */
function sparkSettings(config) {
	const o = { ...SPARKS_DEFAULTS, speed: 1, ...config };
	return { ...o, energy: clamp(o.energy, 0, 1), beat: clamp(o.beat, 0, 400), reach: clamp(o.reach, 0.08, 0.45), glow: clamp(o.glow, 0, 1), scale: clamp(o.scale, 0.25, 4) };
}

/**
 * Makes the sparks for a frame, already flying. The simulation's unit is a
 * `SPARKS_HEIGHT`th of the frame's height at scale 1; everything flies
 * towards greater `x` (`flip` is only in the drawing).
 *
 * @param {RicochetSparksConfig} config The settings.
 * @param {number} aspect The frame's width over its height.
 * @returns {Sparks} The sparks.
 */
export function createSparks(config, aspect) {
	const o = sparkSettings(config);
	const random = seededRandom(o.seed * 9973 + 255);
	const between = (/** @type {number} */ lo, /** @type {number} */ hi) => lo + (hi - lo) * random();
	/** A normal spread about 0. */
	const spread = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
	const height = SPARKS_HEIGHT / o.scale;
	const width = height * clamp(aspect, 0.1, 10);
	const depth = o.reach * height;
	const edges = o.edges === 'top' ? [0] : o.edges === 'bottom' ? [1] : [0, 1];
	/** Rates are for the sketch's width, and strikes start in the margin upwind too. */
	const wide = (width + MARGIN) / RATE_WIDTH;
	/** What each edge is owed towards its next strike: out of step with each other. */
	const owed = [0, 0.5];
	let wind = 0;
	/** The beat's own running average, and the wait before the next can count. */
	let average = 0;
	let wait = 0;

	/** Sparks struck during a step: they fly from the next. */
	/** @type {Spark[]} */
	let struck = [];

	/** @returns {Spark} A spark. */
	const sparkOf = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ vx, /** @type {number} */ vy, /** @type {number} */ life) => ({
		x, y, vx, vy, life,
		age: 0, width: 1, bright: 1,
		lane: depth * lerp(0.02, 0.7, random() ** 1.3),
		ember: false, forks: false, bounces: 0, skip: null,
		path: [x, y, field.clock],
	});

	/** Something hits an edge: a flash, a cone of sparks forward, and it goes on to skip along the edge. */
	const strike = (/** @type {number} */ edge, /** @type {number} */ x, /** @type {number} */ power, /** @type {number} */ skips) => {
		const { flat } = field;
		const y = edge ? height : 0;
		const inward = edge ? -1 : 1;
		field.flashes.push({ x, y, power, age: 0 });

		// one cone a strike, so each burst has a shape of its own
		const low = 1 - 0.65 * flat;
		const mid = between(ANGLES[0], ANGLES[1]) * low;
		const cone = CONE * between(0.5, 1.3) * low;
		const n = Math.round(COUNT * (0.25 + 0.75 * power) * between(0.7, 1.3) * Math.min(1, power * 4));
		for (let i = 0; i < n && field.sparks.length + struck.length < SPARKS_MOST; i++) {
			const angle = Math.min(1.35, Math.abs(mid + spread() * cone * 0.6) + 0.02);
			const fast = lerp(SPEED[0], SPEED[1], random()) * (0.55 + 0.45 * power) + wind * 0.5;
			const s = sparkOf(x, y, Math.cos(angle) * fast, Math.sin(angle) * fast * inward, lerp(LIFE[0], LIFE[1], random() ** 1.7) * (1 + 0.5 * flat));
			// lying flat they are a wide stream, or they would pile up white at one place
			s.x -= flat * between(0, MARGIN);
			s.y += flat * s.lane * between(0.2, 1) * inward;
			s.path = [s.x, s.y, field.clock];
			s.width = between(0.55, 1.15);
			s.bright = between(0.6, 1);
			s.forks = random() < FORKS;
			if (random() < EMBERS) {
				s.ember = true;
				s.forks = false;
				s.vx *= 0.45;
				s.vy *= 0.6;
				s.life *= 1.6;
				s.width *= 0.7;
			}
			struck.push(s);
		}
		if (skips <= 0) return;

		// the next leap: where it lands and how high it goes, then the speed and the pull that do it
		const gap = between(LEAP[0], LEAP[1]) * (0.5 + 0.5 * power);
		const air = gap / (between(LEAP_SPEED[0], LEAP_SPEED[1]) + wind);
		const high = Math.min(depth * 0.5, gap * between(0.05, 0.22)) * (1 - 0.7 * flat);
		const s = sparkOf(x, y, gap / air, ((4 * high) / air) * inward, air * 1.5);
		s.skip = { edge, left: skips, power: power * KEPT, pull: ((-8 * high) / (air * air)) * inward };
		s.width = 1.5;
		struck.push(s);
	};

	/** One bursts into a few smaller ones. */
	const burst = (/** @type {Spark} */ p) => {
		const n = 2 + Math.floor(random() * 3);
		const fast = Math.hypot(p.vx, p.vy);
		const way = Math.atan2(p.vy, p.vx);
		for (let i = 0; i < n; i++) {
			const angle = way + between(-0.9, 0.9) * (1 - 0.8 * field.flat);
			const speed = fast * between(0.4, 1) + 120;
			const s = sparkOf(p.x, p.y, Math.abs(Math.cos(angle)) * speed, Math.sin(angle) * speed, (p.life - p.age) * between(0.3, 0.8));
			s.width = p.width * 0.7;
			struck.push(s);
		}
	};

	/** Moves a spark on: it takes up the wind, falls or levels out, comes off an edge, and lays its path. */
	const fly = (/** @type {Spark} */ p, /** @type {number} */ dt) => {
		p.age += dt;
		if (p.age > p.life) return;
		const { flat, clock } = field;
		if (p.skip) p.vy += p.skip.pull * dt;
		else {
			const kept = Math.exp(-DRAG * dt);
			p.vx = lerp(wind, p.vx, kept); // the drag is against the moving air
			p.vy = p.vy * kept + GRAVITY * (1 - flat) * dt;
			// lying flat, it drifts to a lane of its own and is never steep
			const off = (p.y < height / 2 ? p.lane : height - p.lane) - p.y;
			const most = Math.abs(p.vx) * FLAT_SLOPE;
			p.vy = lerp(p.vy, clamp(off * 4, -most, most), 1 - Math.exp(-FLAT_RATE * flat * dt));
		}
		p.x += p.vx * dt;
		p.y += p.vy * dt;

		const over = p.y < 0 && p.vy < 0;
		if (over || (p.y > height && p.vy > 0)) {
			p.y = over ? 0 : height;
			if (p.skip) {
				p.path.push(p.x, p.y, clock);
				p.age = p.life;
				strike(p.skip.edge, p.x, p.skip.power, p.skip.left - 1);
				return;
			}
			p.vy *= -BOUNCE;
			p.vx *= 0.8;
			if (++p.bounces > BOUNCES) p.age = p.life;
		}
		if (p.forks && p.age > p.life * 0.45) {
			p.forks = false;
			burst(p);
		}
		p.path.push(p.x, p.y, clock);
		// forget what the shutter can no longer show, now and then
		if (p.path.length > 270) {
			let old = 0;
			while (p.path[old + 5] < clock - SHUTTER[1]) old += 3;
			p.path.splice(0, old);
		}
	};

	/** How hard it is playing now, 0–1: a slow wander up to `energy`. */
	const levelAt = (/** @type {number} */ clock) => o.energy * lerp(1 / 9, 1, clamp((gnoise(clock * 0.6, o.seed * 1.7 + 0.5) - 0.25) * 2, 0, 1));

	/** The power of a beat that falls in this step, or 0: a level that jumps over its own average. */
	const beatOf = (/** @type {number} */ level, /** @type {number} */ dt) => {
		if (!o.beat) return 0;
		const now = (0.3 + 0.5 * level) * Math.exp(-(field.clock % (60 / o.beat)) / BEAT_FALL);
		average = lerp(average, now, 1 - Math.exp(-dt / BEAT_AVERAGE));
		wait = Math.max(0, wait - dt);
		const rise = now - average;
		if (wait > 0 || rise < BEAT_RISE) return 0;
		wait = BEAT_GAP;
		return Math.min(1, 0.3 + rise);
	};

	/** @type {Sparks} */
	const field = {
		width,
		height,
		depth,
		sparks: [],
		flashes: [],
		clock: 0,
		open: SHUTTER[0],
		flat: 0,
		step(seconds) {
			const steps = Math.ceil(seconds / STEP - 1e-9);
			for (let i = 0; i < steps; i++) {
				const dt = seconds / steps;
				field.clock += dt;
				const level = levelAt(field.clock);
				wind = lerp(WIND[0], WIND[0] + WIND[1], level);
				field.flat = clamp((level - FLAT_FROM) / FLAT_OVER, 0, 1);
				field.open = lerp(SHUTTER[0], SHUTTER[1], field.flat);

				const beat = o.energy > 0 ? beatOf(level, dt) : 0;
				for (const edge of edges) {
					if (beat) strike(edge, between(-MARGIN, width), beat, SKIPS);
					owed[edge] += (o.energy > 0 ? RATE[0] + RATE[1] * level : 0) * wide * dt;
					while (owed[edge] >= 1) {
						owed[edge] -= between(0.6, 1.4); // uneven gaps, the same average
						// squared: quiet it stays small, loud it throws full cones
						strike(edge, between(-MARGIN, width), clamp(0.08 + level * level * between(0.4, 1.1), 0, 1), level > 0.3 ? Math.floor(random() * (SKIPS + 1)) : 0);
					}
				}
				for (const p of field.sparks) fly(p, dt);
				if (struck.length) field.sparks.push(...struck);
				struck = [];
				for (const f of field.flashes) f.age += dt;
			}
			// one is gone when its streak has run out behind it
			field.sparks = field.sparks.filter((p) => p.age <= p.life + field.open && p.x <= width + 400);
			field.flashes = field.flashes.filter((f) => f.age <= FLASH_LIFE);
		},
	};
	field.step(WARM);
	return field;
}

/**
 * The part of a spark's path the shutter still shows, newest first: at each
 * point the place and how far along it is, from 0 where the shutter opened to
 * 1 now. Points that add no shape are left out, but never a bounce.
 *
 * @param {Sparks} field The sparks.
 * @param {Spark} p One of them.
 * @param {number[]} [out] Where to write: x, y and how far along, in turn.
 * @returns {number[]} The same array, as long as the path is.
 */
export function streakOf(field, p, out = []) {
	const from = field.clock - field.open;
	const gap = lerp(22, 45, field.flat); // long streaks are nearly straight
	const { path } = p;
	out.length = 0;
	for (let i = path.length - 3; i >= 0; i -= 3) {
		let [x, y, t] = [path[i], path[i + 1], path[i + 2]];
		if (t < from) {
			if (i === path.length - 3) return out;
			// the last piece is cut where the shutter opened, so a streak doesn't flicker
			const u = (from - t) / Math.max(1e-6, path[i + 5] - t);
			x = lerp(x, path[i + 3], u);
			y = lerp(y, path[i + 4], u);
			t = from;
		}
		const last = t <= from || i === 0;
		const n = out.length;
		if (!n || last || y <= 0 || y >= field.height || Math.hypot(x - out[n - 3], y - out[n - 2]) > gap) out.push(x, y, clamp((t - from) / field.open, 0, 1));
		if (last) break;
	}
	return out;
}

/** How far a spark has cooled, 0 fresh to 1 out (an ember starts out cool), and how bright it still is. */
const heatOf = (/** @type {Spark} */ p) => {
	const a = clamp(p.age / p.life, 0, 1);
	return p.ember ? COOL + (1 - COOL) * a : a;
};
const lightOf = (/** @type {Sparks} */ field, /** @type {Spark} */ p) => p.bright * (1 - 0.5 * field.flat) * clamp((1 - p.age / p.life) / 0.3, 0, 1);

/** Where along its cooling a spark passes its middle colour and then the colour asked for. */
const WARMING = 0.35;
const COOL = 0.75;

/** Floats a corner carries: where it is, its place on the soft sprite (`u` along, `v` and `w` across: `v / w`), how cool it is (below 0 for a flash) and how strong. */
const FLOATS = 7;

/**
 * Writes the sparks' geometry: a ribbon along each streak with a round end
 * at either side, and a square a flash.
 *
 * @param {Sparks} field The sparks.
 * @param {(size: number) => Float32Array} room Gives an array of at least that many floats, keeping what is written.
 * @returns {number} How many corners were written.
 */
export function sparksMesh(field, room) {
	let out = room(4096);
	let n = 0;
	/** One corner. */
	const put = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ u, /** @type {number} */ v, /** @type {number} */ w, /** @type {number} */ heat, /** @type {number} */ light) => {
		if (n + FLOATS > out.length) out = room(out.length * 2);
		out[n++] = x;
		out[n++] = y;
		out[n++] = u;
		out[n++] = v;
		out[n++] = w;
		out[n++] = heat;
		out[n++] = light;
	};

	for (const f of field.flashes) {
		const left = 1 - f.age / FLASH_LIFE;
		const high = FLASH * (0.4 + 0.6 * f.power);
		const light = left * left * (0.3 + 0.7 * f.power);
		for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) put(f.x + u * high * 1.5, f.y + v * high, u, v, 1, -1, light);
	}

	/** @type {number[]} */
	const streak = [];
	for (const p of field.sparks) {
		const light = lightOf(field, p);
		if (light < 0.004) continue;
		streakOf(field, p, streak);
		const last = streak.length - 3;
		if (last < 3) continue;
		const half = GLOW_WIDTH * p.width;
		if (Math.max(streak[0], streak[last]) < -half || Math.min(streak[0], streak[last]) > field.width + half) continue;
		const heat = heatOf(p);
		let [lx, ly, lnx, lny, lw, ll] = [0, 0, 0, 0, 0, 0];
		for (let i = 0; i <= last; i += 3) {
			const a = Math.max(0, i - 3);
			const b = Math.min(last, i + 3);
			let dx = streak[b] - streak[a];
			let dy = streak[b + 1] - streak[a + 1];
			const length = Math.hypot(dx, dy);
			if (length < 0.001) [dx, dy] = [-1, 0];
			else [dx, dy] = [dx / length, dy / length];
			const [x, y, along] = [streak[i], streak[i + 1], streak[i + 2]];
			// thinner and dimmer towards its tail
			const w = half * (0.55 + 0.45 * along);
			const l = light * (0.35 + 0.65 * along);
			const nx = -dy * w;
			const ny = dx * w;
			if (i) {
				// v over w is exact across a piece whose ends differ in width: v alone would bend the core
				put(lx + lnx, ly + lny, 0, lw, lw, heat, ll);
				put(x + nx, y + ny, 0, w, w, heat, l);
				put(x - nx, y - ny, 0, -w, w, heat, l);
				put(lx + lnx, ly + lny, 0, lw, lw, heat, ll);
				put(x - nx, y - ny, 0, -w, w, heat, l);
				put(lx - lnx, ly - lny, 0, -lw, lw, heat, ll);
			}
			if (i === 0 || i === last) {
				// a round end, away from the path
				const s = i ? w : -w;
				put(x + nx, y + ny, 0, 1, 1, 1, heat, l);
				put(x + nx + dx * s, y + ny + dy * s, 1, 1, 1, heat, l);
				put(x - nx + dx * s, y - ny + dy * s, 1, -1, 1, heat, l);
				put(x + nx, y + ny, 0, 1, 1, 1, heat, l);
				put(x - nx + dx * s, y - ny + dy * s, 1, -1, 1, heat, l);
				put(x - nx, y - ny, 0, -1, 1, heat, l);
			}
			[lx, ly, lnx, lny, lw, ll] = [x, y, nx, ny, w, l];
		}
	}
	return n / FLOATS;
}

/** @typedef {import('./color.js').Rgb} Rgb */
const mixed = (/** @type {Rgb} */ a, /** @type {Rgb} */ b, /** @type {number} */ t) => /** @type {Rgb} */ (a.map((v, i) => lerp(v, b[i], t)));
/** Whether a ground is light enough that sparks have to be laid over it, not added to it. */
const isLight = (/** @type {Rgb} */ [r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55;

/**
 * The colours a spark passes through as it cools: fresh, warm, the colour
 * asked for, and out. On a dark ground it starts nearly white and ends dim;
 * on a light one it starts deep and ends pale.
 *
 * @param {RicochetSparksConfig} config The settings (`color`, `hot`, `background`).
 * @returns {{ hot: Rgb, warm: Rgb, cool: Rgb, spent: Rgb, ink: boolean }} The four colours, and whether they are ink on a light ground.
 */
export function sparkColors(config) {
	const o = sparkSettings(config);
	const cool = parseColor(o.color);
	const ground = parseColor(o.background);
	const ink = isLight(ground);
	const hot = o.hot ? parseColor(o.hot) : ink ? mixed(cool, [0, 0, 0], 0.35) : mixed(cool, [1, 1, 1], 0.92);
	return { hot, warm: mixed(cool, hot, 0.46), cool, spent: ink ? mixed(cool, ground, 0.45) : mixed(cool, [0, 0, 0], 0.52), ink };
}

/**
 * A CSS `background` that stands in before the shader starts and without
 * WebGPU: the ground, with a faint glow along each struck edge.
 *
 * @param {RicochetSparksConfig} config The settings (`color`, `background`, `edges`, `reach`).
 * @returns {string} The CSS background.
 */
export function sparksStill(config) {
	const o = sparkSettings(config);
	const [color, ground] = [o.color, o.background].map((c) => toHex(parseColor(c)));
	const deep = Math.round(o.reach * 25);
	const band = (/** @type {string} */ side) => `linear-gradient(to ${side}, ${color}1a, transparent ${deep}%)`;
	return [o.edges !== 'bottom' && band('bottom'), o.edges !== 'top' && band('top'), ground].filter(Boolean).join(', ');
}

/** The still's whole step, in the simulation's units: about a pixel on a card. */
const STILL_UNIT = 2;

/**
 * The first frame as SVG, for under the canvas: the sparks the shader opens
 * on, the brightest of them, as fine lines, a few over a wide faint one. A
 * kilobyte or two.
 *
 * @param {RicochetSparksConfig} config The settings.
 * @param {number} aspect The frame's width over its height.
 * @param {number} [most=110] The most sparks drawn, the brightest first; a quarter of them get a glow.
 * @returns {string} An `<svg>`, sized to fill its box.
 */
export function sparksStillSvg(config, aspect, most = 110) {
	const o = sparkSettings(config);
	const field = createSparks(config, aspect);
	const { width, height, depth } = field;
	const n = (/** @type {number} */ v) => Math.round(v / STILL_UNIT);
	const list = (/** @type {number[]} */ v) => v.map((x, i) => (i && x >= 0 ? ` ${x}` : `${x}`)).join('');
	const { warm, cool, ink } = sparkColors(config);
	/** How much of a spark shows: none past the reach. */
	const shows = (/** @type {number} */ y) => {
		const f = clamp((1 - Math.min(o.edges === 'bottom' ? Infinity : y, o.edges === 'top' ? Infinity : height - y) / depth) / 0.4, 0, 1);
		return f * f * (3 - 2 * f);
	};
	const seen = field.sparks
		.map((p) => ({ line: streakOf(field, p), light: lightOf(field, p) * shows(p.y), heat: heatOf(p) }))
		.filter(({ line, light }) => light > 0.2 && line.length > 3 && line[0] > 0 && line[line.length - 3] < width)
		.sort((a, b) => b.light - a.light)
		.slice(0, most);
	/** Lines as one path, each from its head back to its tail. */
	const lines = (/** @type {typeof seen} */ some) =>
		some
			.map(({ line }) => {
				const at = [[n(line[0]), n(line[1])]];
				// its ends, and where it bounced
				for (let i = 3; i < line.length; i += 3) if (i === line.length - 3 || line[i + 1] <= 0 || line[i + 1] >= height) at.push([n(line[i]), n(line[i + 1])]);
				return `M${list(at[0])}l${list(at.slice(1).flatMap(([x, y], i) => [x - at[i][0], y - at[i][1]]))}`;
			})
			.join('');
	const stroke = (/** @type {typeof seen} */ some, /** @type {Rgb} */ color, /** @type {number} */ w) => (some.length ? `<path stroke="${toHex(color)}" stroke-width="${w}" d="${lines(some)}"/>` : '');
	const turn = o.flip ? ` transform="matrix(-1 0 0 1 ${n(width)} 0)"` : '';
	const all = seen.length ? `<path stroke="${toHex(cool)}" stroke-width="8" stroke-opacity="${Math.round(o.glow * (ink ? INK_GLOW : 1) * 50) / 100}" d="${lines(seen.slice(0, Math.ceil(most / 4)))}"/>` : '';
	return `<svg viewBox="0 0 ${n(width)} ${n(height)}" preserveAspectRatio="none" width="100%" height="100%" aria-hidden="true"><g fill="none" stroke-linecap="round"${turn}>${all}${stroke(seen.filter((s) => s.heat < COOL * 0.7), warm, 1.6)}${stroke(seen.filter((s) => s.heat >= COOL * 0.7), cool, 1.4)}</g></svg>`;
}

/** The ground: one flat colour. */
const GROUND = `
@fragment fn fs() -> @location(0) vec4f { return vec4f(u.ground, 1.0); }
`;

/**
 * The sparks: each corner's place on a soft sprite, (1 − r²)², and on a narrower one for the core. How far the place is from an edge fades it
 * out, pixel by pixel, so the middle is exactly clear.
 */
const SPARKS = `
struct Corner { @builtin(position) pos: vec4f, @location(0) k: vec3f, @location(1) heat: f32, @location(2) light: f32 }
@vertex fn vs(@location(0) p: vec2f, @location(1) k: vec3f, @location(2) heat: f32, @location(3) light: f32) -> Corner {
	let q = p / u.frame * 2.0 - 1.0;
	return Corner(vec4f(q.x * u.flip, -q.y, 0.0, 1.0), k, heat, light);
}
// a soft dot: full in the middle, nothing at its edge
fn soft(at: vec2f) -> f32 {
	let s = max(0.0, 1.0 - dot(at, at));
	return s * s;
}
@fragment fn fs(corner: Corner) -> @location(0) vec4f {
	let at = vec2f(corner.k.x, corner.k.y / max(corner.k.z, 0.0001));
	let flash = corner.heat < 0.0;
	let heat = max(corner.heat, 0.0);
	// from the nearest struck edge, the whole way to where nothing shows
	let y = corner.pos.y / u.res.y;
	let deep = min(select(9.0, y, u.edges.x > 0.5), select(9.0, 1.0 - y, u.edges.y > 0.5)) / u.reach;
	let light = corner.light * (1.0 - smoothstep(0.6, 1.0, deep));

	var core = mix(u.warm, u.cool, clamp((heat - ${WARMING}) / ${COOL - WARMING}, 0.0, 1.0));
	core = mix(u.hot, core, clamp(heat / ${WARMING}, 0.0, 1.0));
	let going = clamp((heat - ${COOL}) / ${1 - COOL}, 0.0, 1.0);
	core = mix(core, u.spent, going);
	// the glow keeps the sparks' colour while the core is white
	let glow = mix(u.cool, u.spent, going);

	let a = light * soft(at / select(u.core, ${FLASH_CORE}, flash));
	let b = light * soft(at) * select(u.glow * (1.0 - 0.5 * heat), u.flash, flash);
	// added, the two are light; laid over, the core covers its glow
	let under = b * (1.0 - a * u.ink);
	return vec4f(core * a + glow * under, (a + under) * u.ink);
}
`;

/**
 * Starts the sparks on an element: a canvas inside it (its first), at the
 * stage's capped pixel ratio.
 *
 * @param {HTMLElement} el The element.
 * @param {RicochetSparksConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function ricochetSparks(el, config) {
	const o = sparkSettings(config);
	let colors = sparkColors(o);
	/** @type {Sparks | null} */
	let field = null;
	let corners = new Float32Array(16384);
	/** Room for the geometry: a bigger array when it has outgrown this one. */
	const room = (/** @type {number} */ size) => {
		if (size <= corners.length) return corners;
		const more = new Float32Array(size);
		more.set(corners);
		return (corners = more);
	};
	/** What draws the sparks, made for each device. */
	/** @type {{ mesh: import('./gpu.js').RoomyBuffer, sparks: import('./pass.js').Pass }} */
	let tools;
	let count = 0;

	const { stage, stop } = createStage(el, {
		shader: GROUND,
		uniforms: { ground: 'vec3f' },
		alpha: false,
		still: o.speed <= 0,
		async setup({ gpu, set, keep }) {
			set({ ground: parseColor(o.background) });
			const sparks = await createPass(gpu, {
				code: SPARKS,
				uniforms: { res: 'vec2f', frame: 'vec2f', edges: 'vec2f', flip: 'f32', reach: 'f32', core: 'f32', glow: 'f32', flash: 'f32', ink: 'f32', hot: 'vec3f', warm: 'vec3f', cool: 'vec3f', spent: 'vec3f' },
				buffers: [
					{
						arrayStride: FLOATS * 4,
						attributes: [
							{ shaderLocation: 0, offset: 0, format: 'float32x2' },
							{ shaderLocation: 1, offset: 8, format: 'float32x3' },
							{ shaderLocation: 2, offset: 20, format: 'float32' },
							{ shaderLocation: 3, offset: 24, format: 'float32' },
						],
					},
				],
				blend: colors.ink ? 'over' : 'add',
			});
			const shade = colors.ink ? INK_GLOW : 1;
			sparks.set({ edges: [o.edges === 'bottom' ? 0 : 1, o.edges === 'top' ? 0 : 1], flip: o.flip ? -1 : 1, reach: o.reach, glow: o.glow * shade, flash: FLASH_GLOW * shade, ink: colors.ink ? 1 : 0 });
			tools = { sparks: keep(sparks), mesh: keep(vertexBuffer(gpu)) };
		},
		resize({ canvas }) {
			const aspect = Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight);
			// the same sparks at another size; new ones only for another shape
			if (!field || Math.abs(field.width / field.height / aspect - 1) > 0.02) field = createSparks(o, aspect);
			// a core is never thinner than a pixel can show
			const px = canvas.height / field.height;
			tools.sparks.set({ res: [canvas.width, canvas.height], frame: [field.width, field.height], core: Math.max(CORE_WIDTH * (colors.ink ? INK_WIDTH : 1), 1.2 / px) / GLOW_WIDTH });
		},
		update(_stage, _now, dt) {
			if (!field) return;
			if (dt > 0) field.step(dt * Math.max(0, o.speed));
			count = sparksMesh(field, room);
			tools.mesh.write(corners.subarray(0, count * FLOATS));
		},
		after(_stage, _now, _dt, render) {
			if (!count) return;
			const { hot, warm, cool, spent } = colors;
			tools.sparks.set({ hot, warm, cool, spent });
			tools.sparks.draw(render, { vertices: count, buffers: [tools.mesh.buffer()] });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		if (next.colors?.[0]) colors = sparkColors({ ...o, color: next.colors[0] });
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
