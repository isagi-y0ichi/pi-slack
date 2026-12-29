// Named steps of work that must survive the process stopping at any one of them. A test stops it there; in a running Pi
// nothing listens.
export const STEP = Symbol.for("isagi.slack.step");

export function step(name: string): void {
	(globalThis as { [STEP]?: (name: string) => void })[STEP]?.(name);
}
