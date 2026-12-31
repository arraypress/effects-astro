/**
 * @module @arraypress/effects-astro/iso-city
 *
 * A small isometric city in flat-shaded low poly, the way a tidy puzzle
 * game draws one: blocks of buildings with cluttered roofs, parks with
 * round trees, streets with lane markings and zebra crossings, soft
 * shadows, all fading into the background at the edges. Cars drive it,
 * keeping their lanes and their distance, slowing into turns and waiting
 * at crossings while people walk over; some are the brand's taxis, in its
 * colour with a sign on the roof. Click a street and the nearest taxi by road comes: its route
 * draws itself in, and it pulls in at the pin and picks up with a hop.
 * `night` lights the windows, the lamps and the headlights.
 *
 * The city is built once from `seed` into one static mesh (and a baked
 * shadow map); each frame only the cars' places are written, and every car
 * is drawn in one instanced call. The camera drifts very slowly and leans
 * a little towards the pointer, staying isometric. With reduced motion the
 * cars are parked and one frame is drawn. Without WebGPU the element gets
 * `is-flat`, and the component's stylesheet draws a plain street grid.
 *
 * Opaque: it is the whole background of what it fills.
 */

import { createStage } from './stage.js';
import { createPass } from './pass.js';
import { gpuImage } from './texture.js';
import { vertexBuffer } from './gpu.js';
import { STRIDE } from './mesh.js';
import { canHover, isMobileGpu } from './device.js';
import { pointerIn, pressAt } from './pointer.js';
import { watchColors } from './mount.js';
import { buildRoads } from './iso-city/roads.js';
import { INSTANCE, REST, carInstances, peopleInstances, pinInstance, pinStates, ringInstance } from './iso-city/figures.js';
import { cityLook } from './iso-city/look.js';
import { carMesh, cityMesh, personMesh, pinMesh, ribbonMesh } from './iso-city/scene.js';
import { bakeShadows, shadowShift } from './iso-city/shadows.js';
import { BACKGROUND, BUFFERS, CITY, UNIFORMS } from './iso-city/shaders.js';
import { frameNow } from './loop.js';
import { ISO_PITCH, isoCamera } from './iso-camera.js';
import { seededRandom } from './random.js';
import { toHex } from './color.js';
import { firstHit, planCity } from './iso-city/plan.js';
import { createTraffic } from './iso-city/traffic.js';
import { quietUniform } from './wgsl.js';

/**
 * @typedef {object} IsoCityConfig
 * @property {string[]} [colors] Buildings, parks, roads (default warm off-white, sage, graphite; at night slate, deep green, near-black).
 * @property {string} [palette] A shared palette by name (PALETTES; any case), softened into a city, when there are no `colors`.
 * @property {string} [accent] The taxis' colour (default amber).
 * @property {string} [background] The ground the city fades into (default paper; at night midnight).
 * @property {number} [cars=24] How many cars, 0–60.
 * @property {number} [taxis=0.3] How many are taxis: a share (under 1) or a count.
 * @property {number} [speed=1] How fast they drive, 0–3.
 * @property {number} [seed=7] Which city: any number; the same one always builds the same city.
 * @property {number} [size=6] Blocks across, 3–10.
 * @property {boolean} [night=false] Night: lit windows, street lamps, headlights.
 * @property {boolean} [interactive=true] A click on a street calls the nearest taxi.
 * @property {boolean} [drift=true] Let the view drift very slowly.
 * @property {number} [zoom=1] How close the camera is, 0.5–2.
 * @property {'center' | 'left' | 'right'} [side='center'] Where the city sits on a wide screen.
 * @property {{ x?: number, y?: number, radius?: number, depth?: number } | null} [quiet=null]
 *   An area faded towards the background behind copy.
 */

/** The direction towards the sun: from the left and in front, a little over halfway up the sky. */
const SUN = /** @type {[number, number, number]} */ ([-0.55, 1, 0.62].map((v, _, a) => v / Math.hypot(...a)));
/** Light by day and by night: ambient, sky, sun, and the windows' glow. */
const LIGHT = {
	day: { ambient: [0.6, 0.6, 0.62], sky: [0.06, 0.07, 0.09], sun: [0.4, 0.38, 0.34], window: [1, 0.85, 0.6] },
	night: { ambient: [0.64, 0.67, 0.74], sky: [0.04, 0.05, 0.08], sun: [0.16, 0.17, 0.2], window: [1, 0.8, 0.5] },
};
/** How fast a route draws itself in, world units a second. */
const REVEAL = 16;
/** The longest step the traffic takes, seconds: a longer frame is two, so cars never jump far. */
const LONG_FRAME = 1 / 45;

/**
 * The city's plan: the same settings always give the same one.
 *
 * @param {IsoCityConfig} config The settings.
 * @returns {import('./iso-city/plan.js').CityPlan} It.
 */
const cityPlan = (config) => planCity({ seed: config.seed ?? 7, size: Math.max(3, Math.min(10, config.size ?? 6)) });

/**
 * The cars on its roads.
 *
 * @param {IsoCityConfig} config The settings.
 * @param {import('./iso-city/roads.js').Roads} roads The roads.
 * @param {number} paints How many colours cars that are not taxis come in.
 * @param {boolean} parked Whether they stand still.
 * @returns {import('./iso-city/traffic.js').Traffic} The traffic.
 */
function cityTraffic(config, roads, paints, parked) {
	const cars = Math.max(0, Math.min(60, Math.round(config.cars ?? 24)));
	const share = config.taxis ?? 0.3;
	const taxis = share < 1 ? Math.round(cars * share) : Math.round(share);
	return createTraffic(roads, { cars, taxis, speed: config.speed ?? 1, paints, parked, random: seededRandom((config.seed ?? 7) * 31 + 5) });
}

/**
 * Moves the traffic on.
 *
 * @param {import('./iso-city/traffic.js').Traffic} traffic The traffic.
 * @param {number} dt Seconds since the last frame.
 */
function moveTraffic(traffic, dt) {
	const steps = dt > LONG_FRAME ? 2 : 1;
	for (let k = 0; k < steps; k++) traffic.step(dt / steps);
}

/**
 * Forgets the pickups whose last animation has played.
 *
 * @param {import('./iso-city/traffic.js').Traffic} traffic The traffic.
 * @param {(job: import('./iso-city/traffic.js').Job) => void} drop Called with each, to let go of what was made for it.
 */
function forgetJobs(traffic, drop) {
	for (let i = traffic.jobs.length - 1; i >= 0; i--) {
		const job = traffic.jobs[i];
		if (job.state === 'going' || job.state === 'pickup' || traffic.time - job.since <= 1) continue;
		drop(job);
		traffic.jobs.splice(i, 1);
	}
}

/**
 * How much of a taxi's route shows: drawing itself in, then eaten up behind the taxi, and fading out once it is there.
 *
 * @param {import('./iso-city/traffic.js').Job} job The pickup.
 * @param {number} clock The traffic's time, seconds.
 * @returns {[number, number, number] | null} From how far along it, to how far, and its opacity; null when nothing shows.
 */
function routeShown(job, clock) {
	const since = clock - job.since;
	const going = job.state === 'going';
	const fade = going ? 1 : job.state === 'done' ? 0 : Math.max(0, 1 - since / 0.5);
	if (fade <= 0) return null;
	const trim = going ? job.car.odo - job.odo : job.length;
	return [Math.max(0, trim - 0.1), (going ? since : 99) * REVEAL + 0.3, fade];
}

/**
 * Where the city fades into the background.
 *
 * @param {number} extent The city's side, world units.
 * @returns {[number, number, number, number]} Its middle (x, z), and how far from it the fog begins and is whole.
 */
const cityFog = (extent) => [extent / 2, extent / 2, extent / 2 - 1.6, extent / 2 + 2.4];

/**
 * @typedef {object} CityView
 * @property {(dt: number, p: { x: number, y: number, inside: boolean } | null) => void} step Leans it towards the pointer over the element (null for
 *   none), or back, over `dt` seconds.
 * @property {(aspect: number, t: number) => { camera: import('./iso-camera.js').IsoCamera, height: number }} at The camera `t` seconds in, framing
 *   the city for a canvas `aspect` times as wide as it is tall, and the world height it shows.
 */

/**
 * How the city is looked at: a camera that drifts slowly and leans a little towards the pointer.
 *
 * @param {IsoCityConfig} config The settings.
 * @param {number} extent The city's side, world units.
 * @returns {CityView} The view, not leaning.
 */
function cityView(config, extent) {
	const zoom = Math.max(0.5, Math.min(2, config.zoom ?? 1));
	const side = config.side === 'right' ? 0.3 : config.side === 'left' ? -0.3 : 0;
	const drift = config.drift === false ? 0 : 1;
	const lean = { x: 0, y: 0 };
	return {
		step(dt, p) {
			const want = p?.inside ? { x: (p.x - 0.5) * 2, y: (p.y - 0.5) * 2 } : { x: 0, y: 0 };
			lean.x += (want.x - lean.x) * Math.min(1, dt * 2);
			lean.y += (want.y - lean.y) * Math.min(1, dt * 2);
		},
		at(aspect, t) {
			const diagonal = (extent + 1) * Math.SQRT2;
			const width = (diagonal * 0.56) / zoom;
			const height = Math.min(width / aspect, (diagonal * Math.sin(ISO_PITCH) * 0.92) / zoom);
			const camera = isoCamera({
				target: [extent / 2 + Math.sin(t * 0.021) * 0.9 * drift, 0, extent / 2 + Math.cos(t * 0.017) * 0.9 * drift - 0.9 * drift],
				yaw: Math.PI / 4 + lean.x * 0.07,
				pitch: ISO_PITCH + lean.y * 0.035,
				height,
				aspect,
				depth: extent * 2 + 20,
				// to one side only where there is room beside it
				shift: [aspect > 1.15 ? side : 0, 0],
			});
			return { camera, height };
		},
	};
}

/**
 * Calls a taxi to the street under a press.
 *
 * @param {import('./iso-city/traffic.js').Traffic} traffic The traffic.
 * @param {import('./iso-city/plan.js').CityPlan} plan The city.
 * @param {import('./iso-camera.js').IsoCamera} camera The camera it was pressed through.
 * @param {{ x: number, y: number }} at Where on the element (`pressAt`).
 */
function callTaxi(traffic, plan, camera, at) {
	// A press on a building means a street in front of it, not one hidden behind:
	// from where the press meets the building, look a little towards the camera.
	const ground = camera.ground(at.x * 2 - 1, at.y * 2 - 1, 0);
	const hit = firstHit(plan, camera.ground(at.x * 2 - 1, at.y * 2 - 1, 6), ground);
	const eye = Math.hypot(camera.eye[0], camera.eye[2]) || 1;
	const p = hit ? [hit[0] + (camera.eye[0] / eye) * 1.4, hit[2] + (camera.eye[2] / eye) * 1.4] : [ground[0], ground[2]];
	traffic.call(p[0], p[1]);
}

/**
 * Shows the flat city instead: the component's stylesheet draws a plain street grid in the city's colours.
 *
 * @param {HTMLElement} el The element.
 * @param {import('./iso-city/look.js').Look} look The colours.
 */
function flatCity(el, look) {
	el.classList.add('is-flat');
	el.style.setProperty('--iso-ground', toHex(look.background));
	el.style.setProperty('--iso-block', toHex(look.pavement));
	el.style.setProperty('--iso-road', toHex(look.roads));
}

/** The shadow map's side, pixels, and on a phone. */
const SHADOWS = 1024;
const SHADOWS_MOBILE = 768;
/** A pin smaller than this has gone. */
const GONE = 0.01;
/** The route setting of a draw that has none: the whole of it, at full strength. */
const NO_ROUTE = [0, 0, 1];

/**
 * @typedef {object} Mesh
 * @property {GPUBuffer} buffer Its vertices.
 * @property {number} count How many.
 * @property {() => void} destroy Frees it.
 */

/**
 * Puts a mesh on the GPU.
 *
 * @param {import('./gpu.js').Gpu} gpu The device.
 * @param {Float32Array} data Its vertices, STRIDE floats each.
 * @returns {Mesh} It.
 */
function upload(gpu, data) {
	const room = vertexBuffer(gpu, data.byteLength);
	room.write(data);
	return { buffer: room.buffer(), count: data.length / STRIDE, destroy: room.destroy };
}

/**
 * Starts the city on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {IsoCityConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function isoCity(el, config) {
	let look = cityLook(config);
	const plan = cityPlan(config);
	const roads = buildRoads(plan);
	const view = cityView(config, plan.extent);
	const start = frameNow();
	/** The cars and their pickups, from the first frame on: a new device goes on with them. */
	/** @type {import('./iso-city/traffic.js').Traffic | undefined} */
	let traffic;
	/** The camera of the last frame, for finding the street under a press. */
	/** @type {import('./iso-camera.js').IsoCamera | undefined} */
	let camera;
	/** The shadow map, baked once. */
	/** @type {ReturnType<typeof bakeShadows> | undefined} */
	let shadows;
	/** Builds the meshes that carry colours, on the device there is now. */
	/** @type {(() => void) | null} */
	let build = null;
	/** Draws the city into the open render pass. */
	/** @type {(stage: import('./stage.js').Stage, now: number, render: GPURenderPassEncoder) => void} */
	let draw;

	const { stage, stop } = createStage(el, {
		shader: BACKGROUND,
		uniforms: { background: 'vec3f' },
		alpha: false,
		antialias: true,
		depth: true,
		async setup({ gpu, still, keep }) {
			const cars = (traffic ??= cityTraffic(config, roads, look.neutrals.length, still));
			shadows ??= bakeShadows(plan, SUN, isMobileGpu() ? SHADOWS_MOBILE : SHADOWS);
			const shadow = keep(await gpuImage(gpu, shadows.canvas));
			const shared = { code: CITY, uniforms: UNIFORMS, textures: { shadow: /** @type {const} */ ('linear') }, buffers: BUFFERS, samples: 4 };
			const solid = keep(await createPass(gpu, { ...shared, depth: 'write', cull: 'back' }));
			const laid = keep(await createPass(gpu, { ...shared, depth: 'test', blend: 'over' }));
			for (const pass of [solid, laid]) {
				pass.bind({ shadow: shadow.view });
				pass.set({ sun: SUN, shadowShift: shadowShift(SUN, 1), shadowRect: shadows.rect, fog: cityFog(plan.extent), route: NO_ROUTE, pulse: 0 });
			}
			const places = keep(vertexBuffer(gpu));

			/** @type {Record<'city' | 'glow' | 'car' | 'carFx' | 'person' | 'pin' | 'ring', Mesh> | undefined} */
			let meshes;
			/** The routes' meshes, by their pickup. */
			/** @type {Map<number, Mesh>} */
			const ribbons = new Map();
			/** Frees the meshes that carry colours. */
			const clear = () => Object.values(meshes ?? {}).forEach((mesh) => mesh.destroy());
			build = () => {
				clear();
				const city = cityMesh(plan, look);
				const car = carMesh(look);
				const pin = pinMesh(view.at(16 / 9, 0).camera.eye);
				meshes = {
					city: upload(gpu, city.solid),
					glow: upload(gpu, city.glow),
					car: upload(gpu, car.body),
					carFx: upload(gpu, car.effects),
					person: upload(gpu, personMesh(look)),
					pin: upload(gpu, pin.body),
					ring: upload(gpu, pin.ring),
				};
			};
			build();

			draw = ({ canvas }, now, render) => {
				const { city, glow, car, carFx, person, pin, ring } = /** @type {NonNullable<typeof meshes>} */ (meshes);
				const time = (now - start) / 1000;
				const aspect = canvas.width / canvas.height;
				const seen = view.at(aspect, still ? 0 : time);
				camera = seen.camera;
				forgetJobs(cars, (job) => {
					ribbons.get(job.id)?.destroy();
					ribbons.delete(job.id);
				});

				const light = look.night ? LIGHT.night : LIGHT.day;
				const settings = {
					res: [canvas.width, canvas.height],
					view: camera.matrix,
					eye: camera.eye,
					background: look.background,
					accent: look.accent,
					sunColor: light.sun,
					ambient: light.ambient,
					sky: light.sky,
					window: light.window,
					night: look.night,
					time,
					pixel: seen.height / canvas.height,
					quiet: quietUniform(config.quiet, aspect),
				};
				solid.set(settings);
				laid.set(settings);

				// Every place something is drawn: what stands still, the cars, the people (riders at pins, others on crossings), the pins, their rings.
				const people = peopleInstances(cars, roads);
				const pins = pinStates(cars.jobs, cars.time);
				const standing = pins.filter(({ scale }) => scale > GONE);
				const at = { cars: 1, people: 1 + cars.cars.length, pins: 0, rings: 0 };
				at.pins = at.people + people.length / INSTANCE;
				at.rings = at.pins + standing.length;
				const data = new Float32Array((at.rings + pins.length) * INSTANCE);
				data.set(REST);
				carInstances(cars.cars, look, data.subarray(at.cars * INSTANCE));
				data.set(people, at.people * INSTANCE);
				data.set(standing.flatMap(pinInstance), at.pins * INSTANCE);
				data.set(pins.flatMap(ringInstance), at.rings * INSTANCE);
				places.write(data);
				/**
				 * Draws a mesh.
				 *
				 * @param {import('./pass.js').Pass} pass As a solid thing, or laid over them.
				 * @param {Mesh} mesh The mesh.
				 * @param {number} [first] The first of the places it is drawn at; default where it was built.
				 * @param {number} [instances] How many places.
				 */
				const put = (pass, mesh, first = 0, instances = 1) => {
					if (mesh.count && instances) pass.draw(render, { vertices: mesh.count, instances, first, buffers: [mesh.buffer, places.buffer()] });
				};

				put(solid, city);
				put(solid, car, at.cars, cars.cars.length);
				put(solid, person, at.people, people.length / INSTANCE);
				put(solid, pin, at.pins, standing.length);

				laid.set({ route: NO_ROUTE, pulse: 0 });
				if (look.night) put(laid, glow);
				put(laid, carFx, at.cars, cars.cars.length);
				for (const job of cars.jobs) {
					const route = routeShown(job, cars.time);
					if (!route) continue;
					let ribbon = ribbons.get(job.id);
					if (!ribbon) ribbons.set(job.id, (ribbon = upload(gpu, ribbonMesh(job.points))));
					laid.set({ route });
					put(laid, ribbon);
				}
				pins.forEach(({ fade, pulse }, i) => {
					laid.set({ route: [0, 0, fade], pulse });
					put(laid, ring, at.rings + i);
				});
			};

			return () => {
				build = null;
				clear();
				for (const ribbon of ribbons.values()) ribbon.destroy();
			};
		},
		frame({ set }) {
			set({ background: look.background });
		},
		after(st, now, dt, render) {
			if (dt > 0) {
				if (traffic) moveTraffic(traffic, dt);
				view.step(dt, canHover() ? pointerIn(el) : null);
			}
			draw(st, now, render);
		},
		giveUp: () => flatCity(el, look),
	});
	if (!stage) return stop;

	/** @param {PointerEvent} e The press: it calls a taxi to the street under it. */
	const press = (e) => {
		const at = pressAt(el, e);
		if (at && camera && traffic) callTaxi(traffic, plan, camera, at);
	};
	if (config.interactive !== false && !stage.still) document.addEventListener('pointerdown', press, { passive: true });

	const unwatch = watchColors(el, (next) => {
		look = cityLook({ ...config, colors: next.colors, accent: next.glint ?? config.accent });
		build?.();
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
		document.removeEventListener('pointerdown', press);
	};
}
