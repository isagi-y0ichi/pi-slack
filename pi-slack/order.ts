// The order rows that wait for a person are listed in. Pure.

/**
 * The waiting ones first, oldest first, so a new one comes after them and moves none of their buttons; then the rest,
 * newest first.
 */
export function inOrder<T extends { readonly at: number; readonly id?: string }>(
	rows: readonly T[],
	waiting: (row: T) => boolean,
): T[] {
	const older = (a: T, b: T) => a.at - b.at || (a.id ?? "").localeCompare(b.id ?? "");
	return [...rows.filter(waiting).sort(older), ...rows.filter((row) => !waiting(row)).sort((a, b) => older(b, a))];
}
