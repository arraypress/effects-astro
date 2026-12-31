/**
 * @module @arraypress/effects-astro/planet.gpu
 *
 * Draws the planet of ./planet.js, seen from low orbit at sunrise. The sun's
 * path, the clock, the settings and the still are in that file; here are the
 * shader and what feeds it.
 *
 * The Earth's maps are NASA's Blue Marble and Black Marble imagery, public
 * domain (docs/credits.md). The canvas stays clear until they are on the
 * GPU, so the element's own still shows; if they can't be loaded, the Earth
 * is drawn dark, its limb and its sun without them.
 */

import { createGpuStage, SLOW_FPS } from './gpu-stage.js';
import { gpuBytes, gpuImage } from './gpu-texture.js';
import { planetSettings, planetTime, planetAir, sunPlace, ghostCentre, PLANET_KINDS, PLANET_GHOSTS } from './planet.js';
import { WGSL_GRADIENT_NOISE, WGSL_HASH33, WGSL_QUIET } from './wgsl.js';
import { parseColor } from './color.js';
import { quietUniform } from './glsl.js';
import { loadImage } from './image.js';
import { frameNow } from './loop.js';

export { planetPeriod, planetStill } from './planet.js';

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
 * @param {import('./planet.js').PlanetConfig} config The settings.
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

	return createGpuStage(el, {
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
