/** Hash without Sine, three in and three out (the shader's `hash33`); each value 0–1. */
export declare function hash33(x: number, y: number, z: number): [number, number, number];
/** A lattice point's gradient (the shader's `grad`), each part −1 to 1. */
export declare function grad(x: number, y: number): [number, number];
/** Gradient noise with a quintic fade (the shader's `gnoise`), 0–1. */
export declare function gnoise(x: number, y: number): number;
/** The warped field (the shader's `noiseField`): five octaves of gradient noise, each warped by the sum so far; 0–1. */
export declare function noiseField(x: number, y: number, evo: number, wt: number): number;
