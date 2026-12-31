/** The full-screen pass under the city: the backdrop it fades into. It reads `background`. */
export const BACKGROUND: string;

/** What `CITY` reads, as `u.name`, with their WGSL types. */
export const UNIFORMS: Record<string, string>;

/** What `CITY` is drawn from: a mesh's vertices, and an instance for each place it is drawn. */
export const BUFFERS: GPUVertexBufferLayout[];

/** Every mesh: its vertices placed by an instance and seen by the camera; then its material, with flat light, shadows, windows and fog. */
export const CITY: string;
