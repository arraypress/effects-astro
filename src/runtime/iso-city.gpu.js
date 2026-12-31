/**
 * @module @arraypress/effects-astro/iso-city.gpu
 *
 * A small isometric city in flat-shaded low poly (./iso-city.js), drawn
 * with WebGPU. The plan, the traffic, the camera and the meshes are that
 * file's and its folder's; here is what draws them.
 *
 * The city is one static mesh (and a baked shadow map); each frame only
 * the places of what moves are written, one list of instances for all of
 * it, and every car is drawn in one call. Solid things are drawn first,
 * hiding what is behind them; then what is laid over them: shadows, light,
 * routes and rings.
 *
 * With reduced motion the cars are parked and one frame is drawn. Without
 * WebGPU the element gets `is-flat`, and the component's stylesheet draws a
 * plain street grid.
 *
 * Opaque: it is the whole background of what it fills.
 */

import { createGpuStage } from './gpu-stage.js';
import { createPass } from './gpu-pass.js';
import { gpuImage } from './gpu-texture.js';
import { vertexBuffer } from './gpu.js';
import { SUN, LIGHT, cityPlan, cityTraffic, moveTraffic, forgetJobs, routeShown, cityFog, cityView, callTaxi, flatCity } from './iso-city.js';
import { STRIDE } from './mesh.js';
import { canHover, isMobileGpu } from './device.js';
import { pointerIn, pressAt } from './pointer.js';
import { watchColors } from './mount.js';
import { quietUniform } from './glsl.js';
import { buildRoads } from './iso-city/roads.js';
import { INSTANCE, REST, carInstances, peopleInstances, pinInstance, pinStates, ringInstance } from './iso-city/figures.js';
import { cityLook } from './iso-city/look.js';
import { carMesh, cityMesh, personMesh, pinMesh, ribbonMesh } from './iso-city/scene.js';
import { bakeShadows, shadowShift } from './iso-city/shadows.js';
import { BACKGROUND, BUFFERS, CITY, UNIFORMS } from './iso-city/shaders.gpu.js';
import { frameNow } from './loop.js';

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
 * @param {import('./iso-city.js').IsoCityConfig} config The settings.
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
	/** @type {(stage: import('./gpu-stage.js').GpuStage, now: number, render: GPURenderPassEncoder) => void} */
	let draw;

	const { stage, stop } = createGpuStage(el, {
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
				 * @param {import('./gpu-pass.js').Pass} pass As a solid thing, or laid over them.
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
