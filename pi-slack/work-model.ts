// A run's state, its time and its place under the run it was delegated from. Pure.

export type State = "working" | "approval" | "stuck" | "done" | "stopped";

export type Seen = { readonly working: boolean; readonly run: string; readonly mark: string };

/** An open approval first, then what the session says it does now. A question to a person leaves it stuck. */
export function stateOf(seen: Seen, asking: boolean): State {
	if (asking) return "approval";
	if (seen.mark === "asks" || seen.mark === "asking") return "stuck";
	if (seen.working || seen.run === "busy") return "working";
	if (seen.run === "failed") return "stuck";
	return seen.run === "stopped" ? "stopped" : "done";
}

export function elapsedOf(ms: number): string {
	const seconds = Math.max(0, Math.floor(ms / 1000));
	if (seconds < 60) return `${seconds}s`;
	if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
	return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

type Node = { readonly run: { readonly session: string; readonly parent: string; readonly started: number } };

/** Newest first; a delegated run one level under the one it came from, when that one is listed. */
export function tree<T extends Node>(rows: readonly T[]): { row: T; nested: boolean }[] {
	const listed = new Set(rows.map((row) => row.run.session));
	const sorted = [...rows].sort((a, b) => b.run.started - a.run.started);
	return sorted
		.filter((row) => !listed.has(row.run.parent))
		.flatMap((row) => [
			{ row, nested: false },
			...sorted.filter((each) => each.run.parent === row.run.session).map((each) => ({ row: each, nested: true })),
		]);
}

/** The most threads the Work tab follows besides the running ones. */
export const FOLLOWED = 60;

/**
 * The sessions worth following: every running one, then the newest others that failed, never answered or answered
 * since `day` began. Ids sort by when they were made. A channel's whole past is never followed: each is a held object.
 */
export function followed(
	activity: ReadonlyMap<string, Seen & { readonly answeredAt: number }>,
	day: number,
	most = FOLLOWED,
): string[] {
	const running: string[] = [];
	const others: string[] = [];
	for (const [session, seen] of activity) {
		if (seen.working || seen.run === "busy") running.push(session);
		else if (seen.mark === "failed" || seen.answeredAt === 0 || seen.answeredAt >= day) others.push(session);
	}
	return [...running, ...others.sort().slice(-most)].sort();
}
