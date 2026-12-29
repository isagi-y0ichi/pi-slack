// A channel's agent runs, from what each session says of itself now and what the server kept of its start.
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld, useHeldEach, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useState } from "react";
import styles from "./app.module.css";
import { Avatar } from "./avatar-view.tsx";
import type { Thread } from "./contract.ts";
import { type Doing, type Run, SlackFeed } from "./contract-live.ts";
import { useActivity } from "./data.ts";
import { messages } from "./messages.ts";
import { useProgress } from "./progress.ts";
import { elapsedOf, followed, type State, stateOf, tree } from "./work-model.ts";

const READ = ["runs", "approvals", "doing"] as const;

export type Row = {
	readonly run: Run;
	readonly state: State;
	readonly ended: number;
	readonly doing: Doing | null;
};

export function useWork(channel: WorkspaceId): readonly Row[] {
	const activity = useActivity(channel);
	const sessions = followed(activity, new Date().setHours(0, 0, 0, 0));
	const holds = useHeldEach(
		SlackFeed,
		sessions.map((session) => ({ session: session as SessionId })),
		READ,
	);
	return holds.flatMap((hold, at) => {
		if (hold.kind !== "ready") return [];
		const run = hold.held.data.runs[0];
		if (run === undefined) return [];
		const seen = activity.get(sessions[at]!)!;
		const state = stateOf(
			seen,
			hold.held.data.approvals.some((each) => each.status === "open"),
		);
		return [{ run, state, ended: run.ended || seen.answeredAt, doing: hold.held.data.doing }];
	});
}

export const runningIn = (rows: readonly Row[]) =>
	rows.filter((row) => row.state === "working" || row.state === "approval").length;

function useNow() {
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, []);
	return now;
}

function Stop({ session }: { readonly session: SessionId }) {
	const answer = useMainConversation(session);
	const main = answer.kind === "ready" ? answer.main : undefined;
	return main === undefined ? null : <StopOf conversation={main} session={session} />;
}

function StopOf({
	session,
	conversation,
}: {
	readonly session: SessionId;
	readonly conversation: NonNullable<Extract<ReturnType<typeof useMainConversation>, { kind: "ready" }>["main"]>;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(AgentConversation, { session, conversation }, []);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	// Held only by those Pi Roam lets send there.
	const abort = held?.can.stop?.abort;
	return abort === undefined ? null : (
		<button
			className={styles.secondary}
			data-slack-stop=""
			disabled={action.pending}
			onClick={() =>
				action.run(async (ctx) => {
					await abort(ctx);
				})
			}
			type="button"
		>
			{t("stop")}
		</button>
	);
}

const STATES = {
	working: "stateWorking",
	approval: "stateApproval",
	stuck: "stateStuck",
	done: "stateDone",
	stopped: "stateStopped",
} as const;

export function WorkTab({
	rows,
	onOpen,
}: {
	readonly rows: readonly Row[];
	readonly onOpen: (thread: Thread) => void;
}) {
	const { t } = useMessages(messages);
	const now = useNow();
	const progress = useProgress();
	const [open, setOpen] = useState(false);
	const today = new Date(now).toDateString();
	const finished = (row: Row) => row.state === "done" || row.state === "stopped";
	const live = tree(rows.filter((row) => !finished(row)));
	const done = tree(rows.filter((row) => finished(row) && new Date(row.ended).toDateString() === today));
	const line = ({ row, nested }: { row: Row; nested: boolean }) => (
		<div
			className={styles.work}
			data-nested={nested ? "" : undefined}
			data-slack-work={row.run.handle}
			data-state={row.state}
			key={row.run.session}
		>
			<button
				className={styles.workOpen}
				onClick={() => onOpen({ handle: row.run.handle, session: row.run.session as SessionId })}
				type="button"
			>
				<Avatar handle={row.run.handle} />
				<span className={styles.itemBody}>
					<span className={styles.itemLine}>
						<strong>@{row.run.handle}</strong>
						<span className={styles.badge}>{t(STATES[row.state])}</span>
						<span className={styles.aside}>{elapsedOf((finished(row) ? row.ended : now) - row.run.started)}</span>
					</span>
					<span className={styles.itemText}>{row.run.task}</span>
					<span className={styles.aside} data-slack-progress="">
						{progress(row.doing, row.state === "approval", row.state === "working") || t("askedBy", row.run.by)}
					</span>
				</span>
			</button>
			{row.state === "working" || row.state === "approval" ? <Stop session={row.run.session as SessionId} /> : null}
		</div>
	);
	return (
		<div className={styles.scroll} data-slack-work-tab="">
			{live.length === 0 ? <p className={styles.empty}>{t("noWork")}</p> : live.map(line)}
			{done.length === 0 ? null : (
				<>
					<button aria-expanded={open} className={styles.row} onClick={() => setOpen(!open)} type="button">
						{open ? "▾" : "▸"} {t("doneToday", done.length)}
					</button>
					{open ? done.map(line) : null}
				</>
			)}
		</div>
	);
}
