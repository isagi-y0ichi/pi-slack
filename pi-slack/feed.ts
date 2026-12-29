// What a channel's page holds and shows: the holes left when more arrived than one page, and the window of rows in
// the page. Pure.

/** The most message rows in the page, and how far the window moves at once. */
export const WINDOW = 200;
export const STEP = 50;
/** The pages fetched on their own for one hole before the reader is asked. */
export const AUTO_PAGES = 4;

/** Messages not held: those after `after` and before `before`. `pages` counts what was fetched since last asked. */
export type Gap = {
	readonly after: string;
	readonly before: string;
	readonly pages: number;
	readonly stopped: boolean;
};

/** The hole between `held`, the newest id seen before, and the newest page (newest first), if there may be one. */
export function gapOf(
	held: string | undefined,
	recent: readonly { readonly id: string }[],
	more: boolean,
): Gap | undefined {
	const oldest = recent.at(-1)?.id;
	if (held === undefined || oldest === undefined || !more || oldest <= held) return undefined;
	return { after: held, before: oldest, pages: 0, stopped: false };
}

/** What is left of `gap` after the page before it was read; `undefined`: closed. */
export function fill(gap: Gap, page: readonly { readonly id: string }[], more: boolean): Gap | undefined {
	if (!more || page.length === 0 || page.some((each) => each.id <= gap.after)) return undefined;
	const before = page.reduce((low, each) => (each.id < low ? each.id : low), gap.before);
	return { ...gap, before, pages: gap.pages + 1 };
}

/** The rows shown: from `start`'s place on, or the last ones when `start` is null. */
export function windowOf(ids: readonly string[], start: string | null): { readonly from: number; readonly to: number } {
	let from = Math.max(0, ids.length - WINDOW);
	if (start !== null) {
		const at = ids.findIndex((id) => id >= start);
		if (at >= 0) from = at;
	}
	return { from, to: Math.min(ids.length, from + WINDOW) };
}
