/**
 * @module @arraypress/effects-astro/planet
 *
 * A planet seen from low orbit at sunrise, built the way the photographs from
 * orbit look rather than as a globe on a card: the camera a little above the
 * surface, so the planet is a vast dark curve across the lower part of the
 * frame; the sun just behind its limb, cresting and setting back over a slow
 * cycle; the thin layer of air along the limb lit by it (Rayleigh blue far
 * from the sun, Mie white and gold beside it, dark on the night side); the
 * near side in night, city lights on the land, a sliver of day and the sun's
 * glint on the sea where the terminator meets the limb; the planet turning
 * slowly; and, when the sun clears the limb, an anamorphic flare along the
 * horizon (the lens-flare's streak and ghosts, driven by how much of the sun
 * is showing).
 *
 * The Earth is textured from NASA's Blue Marble (day) and Black Marble
 * (night lights) imagery, both public domain (docs/credits.md): `day` is an
 * equirectangular colour map, `aux` the same size with the city lights in its
 * red channel and a water mask in its green. The other planets (a dusty red
 * one, a grey moon, a banded gas giant) are drawn from noise and need no
 * pictures.
 *
 * Every clock is in seconds and the frame is a pure function of the time
 * (nothing kept between frames), so an export can seek it; the whole picture
 * repeats every `period` seconds (`planetPeriod`): the planet turns a whole
 * number of degrees' worth that lines up, and the sun rises and sets a whole
 * number of times.
 *
 * Opaque: it paints space black everywhere. Without WebGPU nothing is drawn;
 * with prefers-reduced-motion it is one still frame (the sun just clear of
 * the limb).
 */

import { createStage, SLOW_FPS } from './stage.js';
import { gpuBytes, gpuImage } from './texture.js';
import { WGSL_GRADIENT_NOISE, WGSL_HASH33, WGSL_QUIET, quietUniform } from './wgsl.js';
import { parseColor } from './color.js';
import { loadImage } from './image.js';
import { frameNow } from './loop.js';

/** @typedef {'earth' | 'mars' | 'moon' | 'giant'} PlanetKind */

/**
 * @typedef {object} PlanetConfig
 * @property {PlanetKind} [kind='earth'] Which planet.
 * @property {string} [day] The Earth's day map (equirectangular, same origin).
 * @property {string} [aux] The Earth's night lights (red) and water mask (green), the same size as `day`.
 * @property {number} [horizon=0.8] Where the limb crosses the middle of the frame, 0–1 from the top.
 * @property {number} [curve=1.8] How strongly the horizon curves (the camera's height): 1 low orbit, nearly flat; 3 high enough to see the globe round.
 * @property {number} [sunX=0.5] Where along the horizon the sun rises, 0–1 from the left.
 * @property {number} [tilt=0] The horizon's roll, in degrees.
 * @property {string} [air='#5b9bff'] The atmosphere's Rayleigh colour (far from the sun).
 * @property {string} [glow='#ffd9a8'] Its colour beside the sun (Mie).
 * @property {string} [streak='#7aa6ff'] The flare's streak.
 * @property {string} [ghost='#ffb36b'] The flare's ghosts' main tint.
 * @property {number} [flare=1] How strong the flare is; 0 for none.
 * @property {number} [lights=1] How bright the night side's city lights are (the Earth).
 * @property {number} [period=96] Seconds before the picture repeats (the sun rises once a period, or `rises` times).
 * @property {number} [rises=1] How many sunrises a period.
 * @property {number} [spin=6] Degrees of longitude the planet turns in a period.
 * @property {number} [longitude=-40] Which longitude faces the camera at time 0.
 * @property {number} [latitude=18] Which latitude the camera looks along (degrees north).
 * @property {number} [rise=0.05] How high the sun climbs over the limb at the top of its cycle, in heights of the frame:
 *   0.02 just clears it, 0.1 lights a broad crescent of day along the limb.
 * @property {number} [phase=0.22] Where in its cycle the sun starts (0 hidden behind the limb, 0.22 cresting, 0.5 at its
 *   highest), so a card that comes into view is already at sunrise.
 * @property {number} [grain=0.025] Fine grain; 0 for none.
 * @property {number} [seed=0] For the noise planets' patterns and the flare's ghosts.
 * @property {number} [speed=1] Plays every clock faster or slower; 0 for one still frame.
 * @property {{ x?: number, y?: number, radius?: number, depth?: number } | null} [quiet=null] An area dimmed (see `quietUniform`).
 */

/** The settings' defaults, shared by the shader and the JS twin. */
export const PLANET_DEFAULTS = {
	kind: /** @type {PlanetKind} */ ('earth'),
	horizon: 0.8,
	curve: 1.8,
	sunX: 0.5,
	tilt: 0,
	air: '#5b9bff',
	glow: '#ffd9a8',
	streak: '#7aa6ff',
	ghost: '#ffb36b',
	flare: 1,
	lights: 1,
	period: 96,
	rises: 1,
	spin: 6,
	longitude: -40,
	latitude: 18,
	grain: 0.025,
	seed: 0,
	rise: 0.05,
	phase: 0.22,
};

/** The kinds, in the shader's numbering. */
const PLANET_KINDS = { earth: 0, mars: 1, moon: 2, giant: 3 };

/**
 * The flare's ghosts: where each lies on the line from the sun through the lens's optical centre (0 the sun, 1 that
 * centre), its radius (heights), how bright, which tint. A card is narrow and a long name spans it, so there is no room
 * beside the lockup: the optical centre (`uGhostC`) sits high to one side, the ghosts climbing from the sun past the
 * lockup to the space above it (one small ghost stays by the horizon), and any in the lockup's band fade out there.
 */
const PLANET_GHOSTS = [
	[0.82, 0.04, 0.03, 0],
	[0.95, 0.07, 0.025, 1],
	[0.12, 0.016, 0.12, 2],
	[1.08, 0.1, 0.012, 0],
	[0.7, 0.009, 0.2, 1],
];

/**
 * The point the flare's ghosts line up through (heights from the middle, y down, as the shader's flare works): high in
 * the frame, to the side away from the sun (the seed picks the side when the sun is central), so the ghosts climb past
 * the lockup into the space above it.
 *
 * @param {{ seed: number }} o The settings.
 * @param {number} aspect Width over height.
 * @param {{ x: number, y: number }} sun Where the sun is (heights from the middle, y up).
 * @returns {[number, number]} The point.
 */
export function ghostCentre(o, aspect, sun) {
	const side = Math.abs(sun.x) > 0.04 * aspect ? -Math.sign(sun.x) : Math.floor(o.seed * 10) % 2 ? 1 : -1;
	return [side * 0.28 * aspect, -0.42];
}

/**
 * The settings, filled with the defaults.
 *
 * @param {PlanetConfig} config The settings.
 * @returns {typeof PLANET_DEFAULTS & PlanetConfig & { speed: number }} The settings.
 */
function planetSettings(config) {
	return { ...PLANET_DEFAULTS, speed: 1, ...config };
}

/**
 * How thick the air along the limb is: the moon has none, so its limb is a hard edge; a gas giant's haze is thick.
 *
 * @param {PlanetKind} kind Which planet.
 * @returns {number} Its strength, 1 the Earth's.
 */
function planetAir(kind) {
	return kind === 'moon' ? 0 : kind === 'giant' ? 1.3 : kind === 'mars' ? 0.55 : 1;
}

/**
 * The planet's own clock. A still one (reduced motion, `speed: 0`) holds the moment the sun has just cleared the limb
 * (0.5 of its cycle: the sun at its highest, the flare at full).
 *
 * @param {PlanetConfig} config The settings.
 * @param {number} seconds Seconds since it started.
 * @returns {number} Seconds, at its speed.
 */
function planetTime(config, seconds) {
	const o = planetSettings(config);
	return o.speed <= 0 ? ((0.5 - o.phase + 1) % 1) * (o.period / Math.max(1, Math.round(o.rises))) : seconds * o.speed;
}

/**
 * How many seconds before the picture repeats exactly (the loop an export records).
 *
 * @param {PlanetConfig} config The settings.
 * @returns {number} Seconds.
 */
export function planetPeriod(config) {
	return planetSettings(config).period;
}

/**
 * The sun's height over the limb at a time (heights; under 0 it is still behind the planet): the shader's `sunLift`.
 *
 * @param {PlanetConfig} config The settings.
 * @param {number} [time=0] Seconds (already at its speed).
 * @returns {number} Heights.
 */
export function sunLift(config, time = 0) {
	const o = planetSettings(config);
	const c = ((((time * o.rises) / o.period + o.phase) % 1) + 1) % 1;
	const ss = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ x) => {
		const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
		return k * k * (3 - 2 * k);
	};
	const rise = ss(0.08, 0.42, c) * (1 - ss(0.62, 0.96, c));
	return -0.018 + (o.rise + 0.018) * rise;
}

/**
 * Where the sun is on the frame at a time, in heights from the middle (y up), and its height over the limb: the
 * shader's camera and limb, worked out once a frame here rather than for every pixel.
 *
 * @param {PlanetConfig} config The settings.
 * @param {number} aspect Width over height.
 * @param {number} [time=0] Seconds (already at its speed).
 * @returns {{ x: number, y: number, lift: number }} The sun's place and lift.
 */
export function sunPlace(config, aspect, time = 0) {
	const o = planetSettings(config);
	const alt = 0.035 * o.curve * o.curve;
	const ro = [0, 1 + alt, 0];
	const dip = Math.acos(1 / (1 + alt));
	const f = 1.6;
	const pitch = dip - Math.atan((o.horizon - 0.5) / f);
	const fw = [0, -Math.sin(pitch), -Math.cos(pitch)];
	const roll = (o.tilt * Math.PI) / 180;
	const rt0 = [1, 0, 0];
	// up0 = cross(rt0, fw)
	const up0 = [rt0[1] * fw[2] - rt0[2] * fw[1], rt0[2] * fw[0] - rt0[0] * fw[2], rt0[0] * fw[1] - rt0[1] * fw[0]];
	const n0 = Math.hypot(...up0);
	const u0 = up0.map((v) => v / n0);
	const rt = rt0.map((v, k) => Math.cos(roll) * v + Math.sin(roll) * u0[k]);
	const up = u0.map((v, k) => Math.cos(roll) * v - Math.sin(roll) * rt0[k]);
	const hits = (/** @type {number} */ x, /** @type {number} */ y) => {
		const d = [0, 1, 2].map((k) => fw[k] * f + rt[k] * x + up[k] * y);
		const n = Math.hypot(...d);
		const rd = d.map((v) => v / n);
		const b = ro[0] * rd[0] + ro[1] * rd[1] + ro[2] * rd[2];
		const cc = ro[0] * ro[0] + ro[1] * ro[1] + ro[2] * ro[2] - 1;
		const h = b * b - cc;
		return h >= 0 && -b - Math.sqrt(h) > 0;
	};
	const x = (o.sunX - 0.5) * aspect;
	let lo = -0.5,
		hi = 0.5;
	for (let i = 0; i < 24; i++) {
		const m = 0.5 * (lo + hi);
		if (hits(x, m)) lo = m;
		else hi = m;
	}
	const lift = sunLift(config, time);
	return { x, y: 0.5 * (lo + hi) + lift, lift };
}

/**
 * A CSS `background` that stands in before the shader starts and without WebGPU: black space, the planet as a vast dark
 * curve across the lower frame with its thin blue limb, the sun just over it and the flare's streak along the horizon.
 *
 * @param {PlanetConfig} config The settings.
 * @returns {string} The CSS background.
 */
export function planetStill(config) {
	const o = planetSettings(config);
	const y = Math.round(o.horizon * 1000) / 10;
	const x = Math.round(o.sunX * 1000) / 10;
	const ground = o.kind === 'giant' ? '#140e0a' : o.kind === 'mars' ? '#0e0706' : o.kind === 'moon' ? '#070707' : '#03060c';
	// the planet: an ellipse far wider than the card, its top on the horizon; a thin warm-then-blue limb along its edge
	const ry = Math.round(260 / o.curve);
	const airy = o.kind === 'moon' ? ground : o.air;
	const planet = `radial-gradient(ellipse 300% ${ry}% at 50% ${Math.round((y + ry) * 10) / 10}%, ${ground} 99.55%, ${o.glow} 99.72%, ${airy} 99.9%, ${airy}00 100.6%)`;
	// the sun on the limb, small and hot, and its streak along the horizon
	const sun = `radial-gradient(circle at ${x}% ${y - 0.8}%, #ffffff 0, #ffffffee 0.7%, ${o.glow}88 2%, ${o.glow}22 6%, transparent 14%)`;
	const streak = `radial-gradient(ellipse 70% 0.9% at ${x}% ${y - 0.8}%, #ffffff 0, ${o.streak}cc 30%, ${o.streak}00 100%)`;
	const haze = `radial-gradient(ellipse 90% 12% at ${x}% ${y}%, ${airy}33 0, transparent 70%)`;
	return [sun, streak, haze, planet, '#000000'].join(', ');
}

/** What the shader reads, as `u.name`. Those named after a setting are that setting; colours are sRGB. */
const UNIFORMS = {
	time: 'f32', // seconds, on the planet's clock (`planetTime`)
	kind: 'f32', // which planet (`PLANET_KINDS`)
	ready: 'f32', // 1 once the Earth has its maps
	horizon: 'f32',
	curve: 'f32',
	tilt: 'f32',
	air: 'vec3f',
	glow: 'vec3f',
	streak: 'vec3f',
	tint: 'array<vec3f, 3>', // the ghosts' tints
	flare: 'f32',
	lights: 'f32',
	period: 'f32',
	spin: 'f32',
	lon: 'f32', // `longitude`
	lat: 'f32', // `latitude`
	grain: 'f32',
	seed: 'f32',
	airK: 'f32', // how thick the air is (`planetAir`)
	sunQ: 'vec2f', // where the sun is, heights from the middle, y up (`sunPlace`)
	lift: 'f32', // its height over the limb (`sunPlace`)
	ghost: 'array<vec4f, 5>', // `PLANET_GHOSTS`
	ghostC: 'vec2f', // the optical centre the ghosts line up through, heights from the middle, y down (`ghostCentre`)
	quiet: 'vec4f', // `quietUniform`
};

/** The fragment shader: a ray a pixel, to the ground or past it through the air, then the lens's flare. */
const SHADER = `
// The maps are read only where the ray meets the ground, and their coordinate jumps at the date line, while the mipmap is
// picked from the step between neighbouring pixels: WGSL refuses that unless told it is meant.
diagnostic(off, derivative_uniformity);
${WGSL_QUIET}
${WGSL_HASH33}
${WGSL_GRADIENT_NOISE}

const PI = 3.14159265;

fn fbm(point: vec2f) -> f32 {
	var x = point;
	var v = 0.0;
	var a = 0.5;
	for (var i = 0; i < 5; i++) { v += a * gnoise(x); x = x * 2.03 + vec2f(17.1, 5.3); a *= 0.5; }
	return v;
}

// the camera: a little above a unit sphere, looking at its horizon
struct Cam { ro: vec3f, fw: vec3f, rt: vec3f, up: vec3f, f: f32 }

fn camera() -> Cam {
	// its height above the surface: higher shows a tighter curve
	let alt = 0.035 * u.curve * u.curve;
	let ro = vec3f(0.0, 1.0 + alt, 0.0);
	let dip = acos(1.0 / (1.0 + alt));            // how far below level the horizon lies
	let f = 1.6;                                   // the lens: focal length in heights
	// pitch down so the horizon lands at u.horizon in the middle of the frame
	let want = (u.horizon - 0.5);                  // heights below the middle
	let pitch = dip - atan(want / f);
	let fw = normalize(vec3f(0.0, -sin(pitch), -cos(pitch)));
	let roll = u.tilt * PI / 180.0;
	let rt0 = vec3f(1.0, 0.0, 0.0);
	let up0 = normalize(cross(rt0, fw));
	let rt = cos(roll) * rt0 + sin(roll) * up0;
	let up = cos(roll) * up0 - sin(roll) * rt0;
	return Cam(ro, fw, rt, up, f);
}

// the ray through a point on the frame (x, y in heights from the middle, y up)
fn rayAt(c: Cam, q: vec2f) -> vec3f { return normalize(c.fw * c.f + c.rt * q.x + c.up * q.y); }

// the nearest hit on the unit sphere, or -1
fn hitSphere(ro: vec3f, rd: vec3f) -> f32 {
	let b = dot(ro, rd);
	let cc = dot(ro, ro) - 1.0;
	let h = b * b - cc;
	if (h < 0.0) { return -1.0; }
	let t = -b - sqrt(h);
	return select(-1.0, t, t > 0.0);
}

// One of the maps, at a point on it. It repeats across, at the date line, and stops at the poles, and a sampler does one or
// the other both ways: near a pole it is read with the one that stops, or the other pole would be mixed into it.
fn map(picture: texture_2d<f32>, uv: vec2f) -> vec3f {
	let across = textureSample(picture, dayMapSampler, uv).rgb;
	let within = textureSample(picture, auxMapSampler, uv).rgb;
	return select(across, within, abs(uv.y - 0.5) > 0.45);
}

fn planetColour(n: vec3f, L: vec3f, rd: vec3f, t: f32) -> vec3f {
	// the planet's own frame: turn it, and tip it so the camera looks along u.lat
	let lon = (u.lon + u.spin * t / u.period) * PI / 180.0;
	// the camera sits over the north pole of its own sphere: tip it so the ground under it is at latitude u.lat
	let lat = (90.0 - u.lat) * PI / 180.0;
	// tilt about x by the latitude, then turn about y by the longitude
	let m = vec3f(n.x, n.y * cos(lat) - n.z * sin(lat), n.y * sin(lat) + n.z * cos(lat));
	// the ground under the camera at longitude u.lon (the map's u 0.5 is Greenwich), east to the right
	let a = atan2(m.x, m.z) + lon;
	let uv = vec2f(fract(a / (2.0 * PI) + 0.5), acos(clamp(m.y, -1.0, 1.0)) / PI);

	let ndl = dot(n, L);
	let day = smoothstep(-0.06, 0.16, ndl);
	var albedo: vec3f;
	var water = 0.0;
	var city = 0.0;
	if (u.kind < 0.5) {
		let c = map(dayMap, uv);
		albedo = pow(c, vec3f(2.2));
		let aux = map(auxMap, uv);
		water = aux.g;
		// only the bright cores: city lights from orbit are sharp clusters, not a glow over the land
		city = pow(smoothstep(0.12, 0.95, aux.r), 2.4) * 1.6 * (1.0 - water);
	} else if (u.kind < 1.5) {
		// a dusty red planet: dark basalt plains and bright dust, valleys
		let s = uv * vec2f(12.0, 6.0) + u.seed;
		let h = fbm(s) * 0.7 + fbm(s * 3.1) * 0.3;
		albedo = mix(vec3f(0.16, 0.06, 0.03), vec3f(0.62, 0.3, 0.16), smoothstep(-0.25, 0.35, h));
		albedo = pow(albedo, vec3f(1.6));
	} else if (u.kind < 2.5) {
		// a grey moon: maria and highlands, craters as soft rings of noise
		let s = uv * vec2f(14.0, 7.0) + u.seed;
		let h = fbm(s);
		let maria = 1.0 - smoothstep(-0.2, 0.05, fbm(uv * vec2f(4.0, 2.0) + u.seed * 1.7));
		albedo = vec3f(0.32 + 0.12 * h) * mix(1.0, 0.55, maria);
		albedo = pow(albedo, vec3f(1.4));
	} else {
		// a gas giant: bands by latitude, sheared by turbulence
		let y = uv.y * 18.0 + fbm(vec2f(uv.x * 9.0, uv.y * 30.0) + u.seed) * 1.4;
		let band = 0.5 + 0.5 * sin(y);
		let a1 = vec3f(0.82, 0.64, 0.44);
		let a2 = vec3f(0.55, 0.36, 0.24);
		let a3 = vec3f(0.9, 0.84, 0.74);
		albedo = mix(mix(a2, a1, band), a3, smoothstep(0.6, 1.0, sin(y * 0.37 + 1.3)) * 0.6);
		albedo = pow(albedo, vec3f(2.0));
	}

	// sunlight on the ground, reddened in the twilight band (the light comes through more air there)
	let sunC = mix(vec3f(1.0, 0.55, 0.3), vec3f(1.0, 0.96, 0.9), smoothstep(0.0, 0.25, ndl));
	var col = albedo * sunC * max(ndl, 0.0) * 1.4 * day;
	// the sun's glint on the sea: sharp where the reflected sun reaches the eye, and a wide sheen round it
	let h = normalize(L - rd);
	let spec = pow(max(dot(n, h), 0.0), 900.0) * 9.0 + pow(max(dot(n, h), 0.0), 60.0) * 0.25;
	col += vec3f(1.0, 0.9, 0.75) * spec * water * day;
	// the night side: city lights on the land
	let lightsC = vec3f(1.0, 0.72, 0.38);
	let night = 1.0 - smoothstep(-0.05, 0.08, ndl);
	col += lightsC * city * night * 1.6 * u.lights;
	// the night side isn't black: moonlight and airglow show the clouds and coasts faintly
	col += albedo * vec3f(0.55, 0.65, 1.0) * 0.022 * night;
	return col;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let px = pos.xy;
	let aspect = u.res.x / u.res.y;
	let q = vec2f((px.x / u.res.y) - 0.5 * aspect, 0.5 - px.y / u.res.y);   // heights from the middle, y up
	let c = camera();
	let rd = rayAt(c, q);

	// the sun: on the limb at sunX, lifted by the cycle (where, found once a frame in JavaScript: sunPlace)
	let lift = u.lift;
	let sunQ = u.sunQ;
	let L = rayAt(c, sunQ);
	// how much of the sun shows over the limb (its disc is about 0.006 heights across)
	let shows = smoothstep(-0.006, 0.006, lift);

	var col = vec3f(0.0);
	let t = hitSphere(c.ro, rd);
	// the air: how close the ray passes to the surface, and whether that air is lit
	let b = -dot(c.ro, rd);
	let near = c.ro + rd * max(b, 0.0);
	let dmin = length(near);
	let H = 0.0032 * u.curve;                       // the air's scale height (a thin layer)
	let cosSun = dot(rd, L);
	// Mie: a forward lobe round the sun, normalised so it peaks near 1
	let g = 0.82;
	var mie = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * cosSun, 1.5) / ((1.0 - g * g) / pow(1.0 - g, 3.0));
	mie = pow(mie, 0.55);
	// how near the sun the air is lit: the dawn arc is bright beside the sun and fades round the limb into night
	let dawn = smoothstep(-0.35, 0.12, dot(normalize(near), L));

	if (t > 0.0) {
		let p = c.ro + rd * t;
		let n = normalize(p);
		if (u.ready > 0.5 || u.kind > 0.5) { col = planetColour(n, L, rd, u.time); }
		// the air seen against the ground right at the limb: a hair of blue haze over the dark curve
		// only in a hair-thin band right under the limb (from low orbit all the ground is seen obliquely, so it is measured by
		// how far below the limb the ray points, not by the angle to the ground)
		let below = max(1.0 - dmin, 0.0);
		let graze = exp(-below / (H * 0.6));
		col += (u.air * 0.35 + u.glow * mie * 1.2) * graze * dawn * u.airK;
	} else {
		// the limb's glow: a bright thin band just above the surface, a fainter halo, falling off into space
		let h = max(dmin - 1.0, 0.0);
		let band = exp(-h / H);
		let halo = exp(-h / (H * 4.0)) * 0.12;
		// the layers seen edge on at sunrise: a warm band hugging the surface beside the sun, blue above it, fading to black
		let layer = mix(u.glow * vec3f(1.0, 0.62, 0.38), u.air, smoothstep(0.0, H * 1.6, h));
		let air = layer * (band * 0.8 + halo) * dawn;
		let glow = u.glow * (band * 1.4 + halo) * mie * dawn;
		col += (air + glow) * (0.45 + 0.55 * shows) * u.airK;
		// the sun itself, where it shows over the limb
		let sd = acos(clamp(cosSun, -1.0, 1.0));
		col += vec3f(1.0, 0.97, 0.92) * ((1.0 - smoothstep(0.0028, 0.0042, sd)) * 6.0 + exp(-sd * sd / 0.00009) * 1.2) * shows;
	}

	// the flare: the lens-flare's streak, veil and ghosts round the sun, as strong as the sun is showing
	if (u.flare > 0.0 && shows > 0.001) {
		let p2 = vec2f(q.x, -q.y);
		let s2 = vec2f(sunQ.x, -sunQ.y);
		let d = p2 - s2;
		let pw = u.flare * shows;
		let along = abs(d.x) / (1.7 * aspect);
		let fall = 1.0 / (1.0 + along * along * 7.0) * (1.0 - smoothstep(0.15, 1.0, along));
		let w = 0.0055;
		col += u.streak * (exp(-abs(d.y) / (w * 3.5)) * 0.5 + exp(-abs(d.y) / w) * 0.7) * fall * pw;
		col += vec3f(1.0) * exp(-abs(d.y) / w) * fall * fall * 0.8 * pw;
		// the veil round the sun: tight; a lens in space scatters little
		col += u.streak * (exp(-dot(d, d) * 260.0) * 0.4 + exp(-length(d) * 18.0) * 0.05) * pw;
		let axis = u.ghostC - s2;
		// ghosts never sit on the name: faded across the lockup's band (the full width, since a long name spans the card)
		let clear = select(1.0, smoothstep(0.19, 0.27, abs(q.y - u.quiet.y)), u.quiet.z > 0.0);
		for (var i = 0; i < 5; i++) {
			let gh = u.ghost[i];
			let gc = s2 + axis * gh.x;
			let rr = length((p2 - gc) / vec2f(0.78, 1.0)) / gh.y;
			let tint = select(select(u.tint[2], u.tint[1], gh.w < 1.5), u.tint[0], gh.w < 0.5);
			col += tint * ((1.0 - smoothstep(0.82, 1.0, rr)) * 0.45 + smoothstep(0.7, 0.97, rr) * (1.0 - smoothstep(0.97, 1.06, rr)) * 0.4) * gh.z * pw * clear;
		}
	}

	col = mix(vec3f(0.0), col, mix(1.0 - u.quiet.w, 1.0, quietOpen(vec2f(q.x, q.y), u.quiet)));
	col = 1.0 - exp(-col * 1.15);                      // a filmic shoulder
	col = pow(col, vec3f(1.0 / 2.2));
	col += (hash33(vec3f(px, floor(u.time * 24.0))).x - 0.5) * u.grain;
	return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

/**
 * Starts the planet on an element: a canvas inside it (its first).
 *
 * @param {HTMLElement} el The element.
 * @param {PlanetConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function planet(el, config) {
	const o = planetSettings(config);
	const start = frameNow();
	const kind = PLANET_KINDS[o.kind] ?? 0;
	/** The Earth's maps, loaded once whatever happens to the device; null when it has none, or they can't be loaded. */
	/** @type {Promise<[HTMLImageElement, HTMLImageElement] | null> | null} */
	let maps = null;
	/** Loads them. @returns {Promise<[HTMLImageElement, HTMLImageElement] | null>} The day and the aux map, or null. */
	const load = () =>
		kind === 0 && o.day && o.aux
			? Promise.all([loadImage(o.day), loadImage(o.aux)]).catch((error) => {
					console.warn('[effects-astro]', error);
					return null;
				})
			: Promise.resolve(null);

	return createStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		textures: { dayMap: 'repeat', auxMap: 'linear' }, // a sampler of each kind: both maps are read with both
		alpha: false,
		still: o.speed <= 0,
		fps: SLOW_FPS, // slow motion: every other frame of a 60 Hz screen is as smooth to the eye
		async setup({ gpu, set, bind, keep }) {
			const streak = parseColor(o.streak);
			set({
				kind,
				horizon: o.horizon,
				curve: o.curve,
				tilt: o.tilt,
				air: parseColor(o.air),
				glow: parseColor(o.glow),
				streak,
				tint: [parseColor(o.ghost), streak, [0.35, 0.95, 0.6]],
				flare: o.flare,
				lights: o.lights,
				period: Math.max(1, o.period),
				spin: o.spin,
				lon: o.longitude,
				lat: o.latitude,
				grain: o.grain,
				seed: o.seed,
				airK: planetAir(o.kind),
				ghost: PLANET_GHOSTS,
			});
			const found = await (maps ??= load());
			set({ ready: !!found });
			if (found) {
				const [dayMap, auxMap] = await Promise.all(found.map(async (map) => keep(await gpuImage(gpu, map, { mipmap: true })).view));
				bind({ dayMap, auxMap });
			} else {
				// the other planets are drawn from noise: something has to be bound all the same
				const { view } = keep(gpuBytes(gpu));
				bind({ dayMap: view, auxMap: view });
			}
		},
		resize({ set, canvas }) {
			set({ quiet: quietUniform(config.quiet, canvas.width / canvas.height) });
		},
		frame({ set, canvas }, now) {
			const aspect = canvas.width / canvas.height;
			const time = planetTime(o, (now - start) / 1000);
			const sun = sunPlace(o, aspect, time);
			set({ time, sunQ: [sun.x, sun.y], ghostC: ghostCentre(o, aspect, sun), lift: sun.lift });
		},
	}).stop;
}
