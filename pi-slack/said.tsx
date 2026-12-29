// A conversation's days and messages: the divider of each day and the line of each message.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect } from "react";
import { type Actions, MessageActions, useLongPress } from "./actions.tsx";
import styles from "./app.module.css";
import { Avatar, Initial } from "./avatar-view.tsx";
import { Body } from "./body.tsx";
import { byDay, dayLabel, type Said } from "./days.ts";
import { messages } from "./messages.ts";

export const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dated = new Intl.DateTimeFormat(undefined, {
	month: "short",
	day: "numeric",
	hour: "numeric",
	minute: "2-digit",
});
const full = new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeStyle: "short" });

export const timeOf = (at: number) => clock.format(at);
/** The time, with the date when it isn't today's. */
export const whenOf = (at: number) =>
	new Date(at).toDateString() === new Date().toDateString() ? clock.format(at) : dated.format(at);
/** The gutter's short time: no day period. */
const gutterTime = (at: number) =>
	clock
		.formatToParts(at)
		.filter((part) => part.type !== "dayPeriod")
		.map((part) => part.value)
		.join("")
		.trim();

/** Rows oldest first, under a divider a day that stays on top while its day scrolls. */
export function Days<T extends Said & { readonly id: string }>({
	rows,
	children,
}: {
	readonly rows: readonly T[];
	readonly children: (row: T, head: boolean) => React.ReactNode;
}) {
	const { t } = useMessages(messages);
	const words = { today: t("today"), yesterday: t("yesterday") };
	return byDay(rows, zone()).map(({ day, rows: said }) => (
		<section className={styles.day} data-slack-day={day} key={day}>
			<h3 className={styles.dayLabel}>
				<span>{dayLabel(day, Date.now(), zone(), words)}</span>
			</h3>
			{said.map(({ row, head }) => children(row, head))}
		</section>
	));
}

/** One message or note. `head`: with who and when; else under the one before, its time shown on hover or focus. */
export function Line({
	author,
	at,
	text,
	head,
	dateToo,
	children,
	aside,
	id,
	actions,
}: {
	readonly author: { readonly kind: string; readonly name: string };
	readonly at: number;
	readonly text: string;
	readonly head: boolean;
	/** Outside a day's section: the header says the date. */
	readonly dateToo?: boolean;
	readonly children?: React.ReactNode;
	readonly aside?: React.ReactNode;
	readonly id?: string | undefined;
	readonly actions?: Actions | undefined;
}) {
	const press = useLongPress();
	const time = (label: string) => (
		<time dateTime={new Date(at).toISOString()} title={full.format(at)}>
			{label}
		</time>
	);
	return (
		<article
			className={styles.message}
			data-head={head ? "" : undefined}
			data-slack-id={id}
			data-slack-message=""
			// biome-ignore lint/a11y/noNoninteractiveTabindex: focus shows a grouped message's time and actions.
			tabIndex={0}
			{...press}
		>
			<div className={styles.gutter}>
				{!head ? (
					time(gutterTime(at))
				) : author.kind === "agent" ? (
					<Avatar handle={author.name} />
				) : (
					<Initial name={author.name} />
				)}
			</div>
			<div className={styles.messageBody}>
				{head ? (
					<div className={styles.meta}>
						<strong>{author.kind === "agent" ? `@${author.name}` : author.name}</strong>
						{time(dateToo === true ? dated.format(at) : clock.format(at))}
					</div>
				) : null}
				<Body agent={author.kind === "agent"} text={text} />
				{children}
				{aside}
			</div>
			{actions === undefined ? null : <MessageActions {...actions} />}
		</article>
	);
}

/** Keeps a conversation at its newest message as one arrives. */
export function useStayAtEnd(end: React.RefObject<HTMLDivElement | null>, newest: string | undefined) {
	useLayoutEffect(() => {
		if (newest !== undefined) end.current?.scrollIntoView({ block: "end" });
	}, [newest, end]);
}
