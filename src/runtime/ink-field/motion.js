/**
 * @module @arraypress/effects-astro/ink-field/motion
 *
 * What moves the ink field's fluid, apart from the passes that draw it:
 * six ambient emitters orbiting for ever, the first spread of ink, the
 * pointer's push, a drop, and `kick`, a beat of the sound the field follows.
 *
 * Adapted from Trirat's ink shader for LumiThemes (smoke-sim.ts), itself
 * ported from a reference stable-fluids sim; its constants and emitters are
 * his, unchanged. `kick` and `drop` are ours.
 */

/** Grid cells on the short side; the long side follows the aspect. */
const GRID = 80;
/** The dye lives on a finer grid than the velocity: sharper edges for the light to read. */
export const DYE_SCALE = 3;
/** Rounds of the pressure solve each step. */
export const PRESSURE_ITERATIONS = 6;
/** How hard the vorticity confinement pushes. */
export const CURL_STRENGTH = 6;
/** How finely ink is striped as it is laid (the stripe pattern's frequency). */
export const STRIPES = 110;
/** Velocity decays to this fraction per 1/60 s, dye to the other. */
const VELOCITY_KEEP = 0.989;
const DYE_KEEP = 0.9975;

/** A drop: how many pushes ring it, how hard each pushes (grid cells a second), and how much ink it holds. */
const DROP_PUSHES = 6;
const DROP_PUSH = 40;
const DROP_INK = 0.55;

/** The ambient emitters: where they orbit, and where on the palette they sit. */
const EMITTERS = [
	{ cx: 0.22, cy: 0.35, rx: 0.18, ry: 0.28, speed: 0.28, phase: 0.0 },
	{ cx: 0.78, cy: 0.3, rx: 0.18, ry: 0.25, speed: 0.24, phase: 0.17 },
	{ cx: 0.25, cy: 0.7, rx: 0.2, ry: 0.24, speed: 0.32, phase: 0.34 },
	{ cx: 0.75, cy: 0.72, rx: 0.18, ry: 0.24, speed: 0.26, phase: 0.5 },
	{ cx: 0.5, cy: 0.5, rx: 0.32, ry: 0.28, speed: 0.2, phase: 0.67 },
	{ cx: 0.5, cy: 0.18, rx: 0.38, ry: 0.14, speed: 0.35, phase: 0.84 },
];

/** A kick: how hard each emitter pushes (grid cells a second, at full strength), and how much ink it lays. */
const KICK_PUSH = 50;
const KICK_INK = 0.025;

/** Where the first spread of ink is laid, 0–1 across and up. */
const SEEDS = [
	[0.15, 0.2], [0.5, 0.18], [0.85, 0.22], [0.12, 0.55], [0.45, 0.5], [0.8, 0.48],
	[0.2, 0.8], [0.55, 0.78], [0.88, 0.75], [0.35, 0.35], [0.65, 0.65], [0.5, 0.9],
];

/**
 * A field a pass works on: the water's velocity, or the ink it carries.
 *
 * @typedef {'velocity' | 'dye'} InkFieldName
 */

/**
 * A soft round splat.
 *
 * @typedef {object} InkSplat
 * @property {[number, number]} at Where, 0–1 across and up.
 * @property {[number, number, number]} value What it adds at its centre: a push in the first two, or an ink's three channels.
 * @property {number} radius Its size, in uv of the height.
 * @property {number} angle The angle its third channel is striped at, radians.
 */

/**
 * The passes the motion runs, whatever draws them.
 *
 * @typedef {object} InkPasses
 * @property {(width: number, height: number) => void} build Makes every field at a grid size (cells), clear.
 * @property {(field: InkFieldName, keep: number, dt: number) => void} advect Moves a field along the velocity for `dt` seconds; it keeps `keep` of itself.
 * @property {(dt: number) => void} vorticity Pushes the velocity along its curl, so eddies keep turning.
 * @property {() => void} project Makes the velocity divergence-free.
 * @property {(field: InkFieldName, splat: InkSplat) => void} splat Adds a splat to a field.
 */

/**
 * The motion of an ink field over its passes.
 *
 * @typedef {object} InkMotion
 * @property {(width: number, height: number) => void} resize Fits the grid to
 *   a canvas's shape; rebuilds and reseeds it if the grid changed.
 * @property {(dt: number) => void} step Moves it on by `dt` seconds, emitters included.
 * @property {(x: number, y: number, dx: number, dy: number, dt: number) => void} stir
 *   Stirs the ink at a point (0–1 across, 0–1 up) by how far the pointer
 *   just moved (dx, dy, the same units) in `dt` seconds.
 * @property {(x: number, y: number) => void} drop Drops a dollop of ink at a
 *   point (0–1 across, 0–1 up), pushed out on every side so it blooms open.
 * @property {(strength: number) => void} kick Stirs the whole field at once, as a beat would: every
 *   emitter pushes hard along its way, and lays a little ink. `strength` 0–1.
 */

/**
 * Sets the motion going over some passes. Call its `resize` first.
 *
 * @param {InkPasses} passes The passes.
 * @returns {InkMotion} The motion.
 */
export function inkMotion(passes) {
	let gridWidth = 0;
	let gridHeight = 0;
	let time = 0;
	/** Where each emitter was last frame, for its direction of travel. */
	let last = EMITTERS.map((e) => ({ x: e.cx, y: e.cy }));

	/**
	 * Pushes the water at a point.
	 *
	 * @param {number} x Where, 0–1 across.
	 * @param {number} y Where, 0–1 up.
	 * @param {number} dx How hard across, grid cells a second.
	 * @param {number} dy How hard up, grid cells a second.
	 * @param {number} radius Its size, in uv of the height.
	 */
	const push = (x, y, dx, dy, radius) => passes.splat('velocity', { at: [x, y], value: [dx, dy, 0], radius, angle: 0 });

	/**
	 * Puts ink of one density and palette phase at a point, laid in stripes at `angle`.
	 *
	 * @param {number} x Where, 0–1 across.
	 * @param {number} y Where, 0–1 up.
	 * @param {number} density How much ink.
	 * @param {number} phase Where on the palette, 0–1.
	 * @param {number} radius Its size, in uv of the height.
	 * @param {number} angle The stripes' angle, radians.
	 */
	const ink = (x, y, density, phase, radius, angle) => passes.splat('dye', { at: [x, y], value: [density, density * phase, density], radius, angle });

	/**
	 * The emitters: small orbiting sources that keep the whole field alive.
	 *
	 * @param {number} dt The step, seconds.
	 */
	const emit = (dt) => {
		const frames = dt * 60;
		EMITTERS.forEach((e, i) => {
			const x = Math.min(0.95, Math.max(0.05, e.cx + Math.cos(time * e.speed + e.phase * 6.28) * e.rx));
			const y = Math.min(0.95, Math.max(0.05, e.cy + Math.sin(time * e.speed * 0.73 + e.phase * 6.28 + 1.2) * e.ry));
			const dx = x - last[i].x;
			const dy = y - last[i].y;
			const len = Math.hypot(dx, dy) + 1e-6;
			const strength = (8 + 3 * Math.sin(i * 2.1)) * frames;
			push(x, y, (dx / len) * strength, (dy / len) * strength, 0.055);
			// Each drifts a little along the palette.
			const phase = (e.phase + 0.1 * Math.sin(time * 0.28 + i)) % 1;
			ink(x, y, Math.min(dt * 12, 0.16) * 0.65, phase < 0 ? phase + 1 : phase, 0.055, i * 1.9 + time * 0.15);
			last[i] = { x, y };
		});
	};

	/** A first spread of ink, so the field is not empty before the emitters catch up. */
	const seed = () => {
		SEEDS.forEach(([x, y], i) => {
			push(x, y, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, 0.1);
			ink(x, y, 0.5, (i / SEEDS.length + 0.05 * Math.random()) % 1, 0.1, Math.random() * 6.28);
		});
	};

	return {
		resize(width, height) {
			const aspect = width / height;
			const w = aspect >= 1 ? Math.round(GRID * aspect) : GRID;
			const h = aspect >= 1 ? GRID : Math.round(GRID / aspect);
			if (w === gridWidth && h === gridHeight) return;
			gridWidth = w;
			gridHeight = h;
			passes.build(w, h);
			last = EMITTERS.map((e) => ({ x: e.cx, y: e.cy }));
			seed();
		},
		step(dt) {
			const frames = dt * 60;
			time += dt;
			passes.advect('velocity', Math.pow(VELOCITY_KEEP, frames), dt);
			passes.vorticity(dt);
			emit(dt);
			passes.project();
			passes.advect('dye', Math.pow(DYE_KEEP, frames), dt);
		},
		drop(x, y) {
			// A ring of pushes outward, so the drop opens rather than sitting there.
			for (let i = 0; i < DROP_PUSHES; i++) {
				const a = (i / DROP_PUSHES) * Math.PI * 2;
				push(x + Math.cos(a) * 0.015, y + Math.sin(a) * 0.015, Math.cos(a) * DROP_PUSH, Math.sin(a) * DROP_PUSH, 0.03);
			}
			ink(x, y, DROP_INK, Math.random(), 0.06, Math.random() * Math.PI * 2);
		},
		stir(x, y, dx, dy, dt) {
			const len = Math.hypot(dx, dy);
			const speed = len / Math.max(dt, 1e-3);
			// No input, no ink: the eased pointer's tail dies out here.
			if (speed < 0.04) return;
			const strength = Math.min(speed * 3.3, 1);
			const frames = dt * 60;
			push(x, y, (dx / len) * strength * 25 * frames, (dy / len) * strength * 25 * frames, 0.04);
			// Smaller and fainter than the ambient ink, and it fades as the hand slows.
			const phase = 0.5 + 0.5 * Math.sin(time * 0.4);
			ink(x, y, 0.06 * strength * frames, phase, 0.035, time * 0.7);
		},
		kick(strength) {
			EMITTERS.forEach((e, i) => {
				const { x, y } = last[i];
				// Along the emitter's way round its orbit, so the beat swirls rather than bursts.
				const a = time * e.speed + e.phase * 6.28 + Math.PI / 2;
				push(x, y, Math.cos(a) * KICK_PUSH * strength, Math.sin(a) * KICK_PUSH * strength, 0.09);
				ink(x, y, KICK_INK * strength, e.phase, 0.05, time * 0.5 + i);
			});
		},
	};
}
