// Time in a conversation: days, what their dividers say, and which messages share a header. Pure.
import { dayOf } from "./search-query.ts";

/** Messages of one author closer together than this share a header. */
export const GROUP_MS = 5 * 60 * 1000;

export type Said = {
	readonly at: number;
	readonly author: { readonly kind: string; readonly name: string };
};

export type Day<T> = {
	readonly day: string;
	readonly rows: readonly { readonly row: T; readonly head: boolean }[];
};

/** `rows`, oldest first, by their day in `zone`; `head`: the message starts a new header. */
export function byDay<T extends Said>(rows: readonly T[], zone: string): Day<T>[] {
	const days: { day: string; rows: { row: T; head: boolean }[] }[] = [];
	let last: T | undefined;
	for (const row of rows) {
		const day = dayOf(row.at, zone);
		let current = days.at(-1);
		if (current?.day !== day) {
			current = { day, rows: [] };
			days.push(current);
			last = undefined;
		}
		const same =
			last !== undefined &&
			last.author.kind === row.author.kind &&
			last.author.name === row.author.name &&
			row.at - last.at < GROUP_MS;
		current.rows.push({ row, head: !same });
		last = row;
	}
	return days;
}

/** What the divider of `day` (`YYYY-MM-DD`) says, `now` being the reader's time. */
export function dayLabel(
	day: string,
	now: number,
	zone: string,
	words: { readonly today: string; readonly yesterday: string },
	locale?: string,
): string {
	const today = dayOf(now, zone);
	if (day === today) return words.today;
	const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
	if (day === yesterday) return words.yesterday;
	return new Intl.DateTimeFormat(locale, {
		weekday: "long",
		day: "numeric",
		month: "long",
		timeZone: "UTC",
		...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
	}).format(Date.parse(`${day}T00:00:00Z`));
}
