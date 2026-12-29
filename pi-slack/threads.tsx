// A thread as its channel shows it: who wrote in it, how much and when.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import styles from "./app.module.css";
import { Avatar, Initial } from "./avatar-view.tsx";
import type { ThreadSummary } from "./contract.ts";
import { messages } from "./messages.ts";
import { timeOf, whenOf } from "./said.tsx";

const FACES = 4;

export function Faces({ people }: { readonly people: ThreadSummary["people"] }) {
	const { t } = useMessages(messages);
	const more = people.length - FACES;
	return (
		<span className={styles.faces} data-slack-faces={people.length}>
			{people
				.slice(0, FACES)
				.map((each) =>
					each.kind === "agent" ? (
						<Avatar handle={each.name} key={`a:${each.name}`} />
					) : (
						<Initial key={`p:${each.name}`} name={each.name} />
					),
				)}
			{more > 0 ? <span className={styles.more}>{t("morePeople", more)}</span> : null}
		</span>
	);
}

export function ThreadRow({
	handle,
	summary,
	working,
	onOpen,
	progress,
}: {
	/** What the run is doing now, `""`: nothing to say. */
	readonly progress?: string;
	readonly handle: string;
	readonly summary: ThreadSummary | undefined;
	readonly working: boolean;
	readonly onOpen: () => void;
}) {
	const { t } = useMessages(messages);
	return (
		<button className={styles.threadRow} data-slack-thread={handle} onClick={onOpen} type="button">
			<Faces people={summary?.people ?? [{ kind: "agent", name: handle }]} />
			<strong>@{handle}</strong>
			{summary === undefined ? null : <span data-slack-thread-count="">{t("messageCount", summary.count)}</span>}
			<span className={styles.aside}>
				{progress ? (
					<span data-slack-progress="">{progress}</span>
				) : working ? (
					t("working", handle)
				) : summary === undefined ? (
					""
				) : (
					t("lastMessage", whenOf(summary.last))
				)}
			</span>
			<span aria-hidden="true" className={styles.go}>
				›
			</span>
		</button>
	);
}

/** The same facts at the top of the open thread, with a line from its start to its last message. */
export function ThreadHead({
	handle,
	summary,
}: {
	readonly handle: string;
	readonly summary: ThreadSummary | undefined;
}) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.threadHead} data-slack-thread-head="">
			<div className={styles.threadFacts}>
				<Faces people={summary?.people ?? [{ kind: "agent", name: handle }]} />
				<strong>@{handle}</strong>
				{summary === undefined ? null : <span>{t("messageCount", summary.count)}</span>}
				<span className={styles.aside}>{summary === undefined ? "" : t("lastMessage", whenOf(summary.last))}</span>
			</div>
			{summary === undefined ? null : (
				<div className={styles.timeline}>
					<span>{whenOf(summary.first)}</span>
					<span aria-hidden="true" />
					<span>{summary.first === summary.last ? timeOf(summary.last) : whenOf(summary.last)}</span>
				</div>
			)}
		</div>
	);
}
