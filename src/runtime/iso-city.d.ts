import type { IsoCamera, Vec3 } from './iso-camera.js';
import type { Look } from './iso-city/look.js';
import type { CityPlan } from './iso-city/plan.js';
import type { Roads } from './iso-city/roads.js';
import type { Job, Traffic } from './iso-city/traffic.js';
import type { PaletteName } from './palettes.js';

export interface IsoCityConfig {
	/** Buildings, parks, roads. Default warm off-white, sage and graphite (at night slate, deep green and near-black). */
	colors?: string[];
	/** A shared palette by name (`PALETTES`, any case), softened into a city, when there are no `colors`; its first colour becomes the taxis'. */
	palette?: PaletteName | (string & {});
	/** The taxis' colour. Default `#f2a53a` (amber; `#ffb547` at night). */
	accent?: string;
	/** The ground the city fades into. Default `#e9e3d8` (`#0d1219` at night). */
	background?: string;
	/** How many cars, 0–60. Default 24. */
	cars?: number;
	/** How many of them are taxis: a share, 0–1, or a count, 1–60. Default 0.3. */
	taxis?: number;
	/** How fast they drive, 0–3; 0 holds them still. Default 1. */
	speed?: number;
	/** Which city, 1–9999: the same seed always builds the same streets and buildings. Default 7. */
	seed?: number;
	/** Blocks across, 3–10. Default 6. */
	size?: number;
	/** Night: lit windows, street lamps, headlight beams and glowing roof signs. Default false. */
	night?: boolean;
	/** A click or tap on a street calls the nearest taxi by road, which drives there and picks up. Default true. */
	interactive?: boolean;
	/** Let the view drift very slowly. Default true. */
	drift?: boolean;
	/** How close the camera is, 0.5–2. Default 1. */
	zoom?: number;
	/** Where the city sits on a wide screen (centred on a narrow one). Default `center`. */
	side?: 'center' | 'left' | 'right';
	/** An area faded towards the background behind copy: centre (0–1 from the top left), radius (a share of the height), depth (0–1). Default none; `{}` for the middle. */
	quiet?: { x?: number; y?: number; radius?: number; depth?: number } | null;
}

/** The direction towards the sun. */
export const SUN: Vec3;

/** Light by day and by night: ambient, sky, sun, and the windows' glow. */
export const LIGHT: Record<'day' | 'night', { ambient: number[]; sky: number[]; sun: number[]; window: number[] }>;

/** The city's plan: the same settings always give the same one. */
export function cityPlan(config: IsoCityConfig): CityPlan;

/** The cars on its roads: `paints` colours for those that are not taxis, and standing still when `parked`. */
export function cityTraffic(config: IsoCityConfig, roads: Roads, paints: number, parked: boolean): Traffic;

/** Moves the traffic on by `dt` seconds, a long frame in two steps. */
export function moveTraffic(traffic: Traffic, dt: number): void;

/** Forgets the pickups whose last animation has played, calling `drop` with each. */
export function forgetJobs(traffic: Traffic, drop: (job: Job) => void): void;

/** How much of a taxi's route shows: from how far along it, to how far, and its opacity; null when nothing does. */
export function routeShown(job: Job, clock: number): [number, number, number] | null;

/** Where the city fades into the background: its middle (x, z), and how far from it the fog begins and is whole. */
export function cityFog(extent: number): [number, number, number, number];

/** How the city is looked at: a camera that drifts slowly and leans a little towards the pointer. */
export interface CityView {
	/** Leans it towards the pointer over the element (null for none), or back, over `dt` seconds. */
	step(dt: number, p: { x: number; y: number; inside: boolean } | null): void;
	/** The camera `t` seconds in, framing the city for a canvas `aspect` times as wide as it is tall, and the world height it shows. */
	at(aspect: number, t: number): { camera: IsoCamera; height: number };
}

/** A view of a city `extent` world units a side, not leaning. */
export function cityView(config: IsoCityConfig, extent: number): CityView;

/** Calls a taxi to the street under a press (`pressAt`), seen through `camera`. */
export function callTaxi(traffic: Traffic, plan: CityPlan, camera: IsoCamera, at: { x: number; y: number }): void;

/** Shows the flat city instead: `is-flat` and the `--iso-*` colours, from which the component's stylesheet draws a plain street grid. */
export function flatCity(el: HTMLElement, look: Look): void;

/** Starts the city in `el`'s canvas. Returns a function that stops it. Without WebGL, `el` gets `is-flat` and the `--iso-*` colours. */
export function isoCity(el: HTMLElement, config: IsoCityConfig): () => void;
