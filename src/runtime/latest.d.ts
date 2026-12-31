/** Slow work that is only wanted while nothing newer has been asked for. */
export interface Latest {
	/** Waits for the work and uses what it made, unless something newer has been taken, or it has been dropped, since. A failure is a warning. */
	take<T>(work: Promise<T>, use: (made: T) => void): void;
	/** Forgets the work there is. */
	drop(): void;
}

/** Keeps only the newest of the slow work it is given. */
export declare function latest(): Latest;
