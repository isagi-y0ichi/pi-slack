// What a list sent to a page keeps: every row that still needs someone, and the newest of the rest, saying when some
// were left out. Pure. Reads of the store itself leave nothing out.

/** A live query's `first` for a list read whole. */
export const EVERY = Number.MAX_SAFE_INTEGER;

export function openAndNewest<T extends { readonly at: number }>(
	rows: readonly T[],
	open: (row: T) => boolean,
	closed: number,
): { readonly rows: T[]; readonly more: boolean } {
	const newest = [...rows].sort((a, b) => b.at - a.at);
	let left = closed;
	const kept = newest.filter((row) => open(row) || left-- > 0);
	return { rows: kept, more: kept.length < rows.length };
}
