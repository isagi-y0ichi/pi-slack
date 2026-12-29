// A channel's messages, oldest at the top, and the composer under them.
import { Button } from "@earendil-works/elanor-react";
import { MyMarks, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useHeld, useLinks, useMessages, useThing } from "@earendil-works/pi-roam/v1/web";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MessageActions, useLongPress } from "./actions.tsx";
import styles from "./app.module.css";
import { Attachments, useAttach, useFiles } from "./attach.tsx";
import { Avatar } from "./avatar-view.tsx";
import { Body } from "./body.tsx";
import { Composer, type Tagging } from "./composer.tsx";
import { type LogId, LogKind, type Message, SeenAt, type Thread, type ThreadSummary } from "./contract.ts";
import { SlackFeed } from "./contract-live.ts";
import type { Activity } from "./data.ts";
import { allowedIn, EnvChip, EnvSelect, useComposerEnvironment, useEnvironments } from "./env-web.tsx";
import { AUTO_PAGES, fill, type Gap, gapOf, STEP, WINDOW, windowOf } from "./feed.ts";
import { ThreadApprovals } from "./live.tsx";
import { LoadState } from "./load-state.tsx";
import { ADMIN_ALIAS } from "./mentions.ts";
import { messages } from "./messages.ts";
import { useProgress } from "./progress.ts";
import { Days, Line, whenOf } from "./said.tsx";
import { quoteOf } from "./text.ts";
import { ThreadRow } from "./threads.tsx";

const LOG_READ = ["recent", "more", "threads"] as const;
const NO_READ = [] as const;

type Props = {
	readonly workspace: WorkspaceId;
	readonly channel: string;
	readonly log: LogId;
	readonly pi: WorkspaceId;
	readonly tagging: Tagging;
	readonly noModel: boolean;
	/** The reader's mark there. */
	readonly seen: number;
	readonly onThread: (thread: Thread) => void;
	/** What the channel's session rows say of each thread now. */
	readonly activity: Activity;
	/** A message to bring into view. */
	readonly focus?: string | undefined;
	/** The reader, whose own messages show their name as it is now. */
	readonly me: { readonly person: string; readonly name: string };
	/** Keeps words in the reader's notes. */
	readonly save: ((text: string) => Promise<unknown>) | undefined;
	/** What an empty channel still lacks. */
	readonly empty?: React.ReactNode;
};

export function Messages(props: Props) {
	const hold = useThing(LogKind, props.workspace, props.log, LOG_READ);
	if (hold.kind === "loading") return <LoadState />;
	if (hold.kind === "failed") return <LoadState error={hold.error} />;
	if (hold.kind === "unavailable") return <LoadState error={hold.why ?? ""} />;
	return <Held {...props} held={hold.held} />;
}

type LogHeld = Extract<ReturnType<typeof useThing<typeof LogKind, typeof LOG_READ>>, { kind: "ready" }>["held"];

/** Records that the reader has read the channel up to `at`. */
function useSeen(workspace: WorkspaceId, at: number | undefined, seen: number) {
	const marks = useHeld(MyMarks, {}, NO_READ);
	const set = marks.kind === "ready" ? marks.held.plain.set : undefined;
	const action = useAction(marks.kind === "ready" ? marks.held : undefined);
	const sent = useRef(seen);
	useEffect(() => {
		if (set === undefined || at === undefined || at <= Math.max(seen, sent.current)) return;
		sent.current = at;
		// The mark only rises, so each one counts.
		action.overlap(async (ctx) => {
			await set({ workspace, row: workspace, mark: SeenAt.name, value: at } as never, ctx);
		});
	}, [set, at, seen, workspace, action]);
}

function Held({
	held,
	workspace,
	log,
	channel,
	tagging,
	noModel,
	seen,
	onThread,
	activity,
	focus,
	me,
	save,
	empty,
}: Props & { readonly held: LogHeld }) {
	const { t } = useMessages(messages);
	const { recent, more, threads: summaries } = held.data;
	const action = useAction(held);
	const [older, setOlder] = useState<{ readonly rows: readonly Message[]; readonly more: boolean }>();
	// Every message seen, so one pushed out of the newest page stays on screen.
	const known = useRef(new Map<string, Message>());
	const rows = useMemo(() => {
		for (const row of [...(older?.rows ?? []), ...recent]) known.current.set(row.id, row);
		return [...known.current.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
	}, [recent, older]);
	const hasMore = older === undefined ? more : older.more;
	const end = useRef<HTMLDivElement>(null);
	const attached = useFiles(workspace, `${recent[0]?.id ?? ""}:${rows.length}`);
	const read = held.can.read;
	const sending = useAction(held);
	const uploads = useAttach(workspace, log);
	const environments = useEnvironments();
	const choices = allowedIn(
		environments,
		workspace,
		tagging.members.map((each) => each.id),
		tagging.members.find((each) => each.handle === tagging.admin)?.id ?? null,
	);
	const picked = useComposerEnvironment(workspace, choices);
	// A thread is read again when its session's row changes, and once when nothing is kept of it yet.
	const before = useRef(new Map<string, string>());
	const refresh = held.can.read?.refresh;
	useEffect(() => {
		if (refresh === undefined) return;
		const due = rows
			.flatMap((row) => row.threads.map((thread) => thread.session))
			.filter((session): session is NonNullable<typeof session> => session !== null)
			.filter((session) => {
				const now = activity.get(session)?.key ?? "";
				const last = before.current.get(session);
				before.current.set(session, now);
				return last === undefined ? !summaries.some((each) => each.session === session) : last !== now;
			});
		if (due.length > 0)
			action.overlap(async (ctx) => {
				await refresh({ sessions: due.slice(-100) }, ctx);
			});
	}, [rows, activity, summaries, refresh, action.overlap]);
	useSeen(workspace, recent[0]?.at, seen);
	// An answer shows once: under the message that asked, the latest of each thread. The rows themselves stay as they are.
	// While the pointer is on a call that waits, newer messages wait too: its buttons stay where they are aimed at.
	const [hold, setHold] = useState<string | null>(null);
	const { shown, answers } = useMemo(
		() => attach(hold === null ? rows : rows.filter((row) => row.id <= hold)),
		[rows, hold],
	);
	// Only a window of the rows is in the page. `null`: it follows the newest.
	const [start, setStart] = useState<string | null>(null);
	const ids = useMemo(() => shown.map((row) => row.id), [shown]);
	const { from, to } = windowOf(ids, start);
	const visible = useMemo(() => shown.slice(from, to), [shown, from, to]);
	const list = useRef<HTMLDivElement>(null);
	/** At the newest message, so new ones are followed. */
	const stuck = useRef(true);
	/** The first row in sight and where it is, kept there when rows come and go above it. */
	const anchor = useRef<{ readonly id: string; readonly offset: number }>(undefined);
	const focused = useRef(false);
	const rowOf = (id: string) => list.current?.querySelector<HTMLElement>(`[data-slack-id="${CSS.escape(id)}"]`);
	const newest = hold ?? recent[0]?.id;
	useEffect(() => {
		if (hold === null) return;
		// A card that goes away under the pointer tells no one that the pointer left it.
		const timer = setInterval(() => {
			if (list.current?.querySelector("[data-slack-asking]:hover") == null) setHold(null);
		}, 200);
		return () => clearInterval(timer);
	}, [hold]);
	const onPointerOver = (event: React.PointerEvent) => {
		if (hold !== null || event.pointerType === "touch") return;
		if ((event.target as Element).closest("[data-slack-asking]") !== null) setHold(rows.at(-1)?.id ?? null);
	};
	useLayoutEffect(() => {
		if (newest !== undefined && stuck.current) end.current?.scrollIntoView({ block: "end" });
	}, [newest]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs when the rows in the page change.
	useLayoutEffect(() => {
		const box = list.current;
		if (box === null) return;
		if (!stuck.current && anchor.current !== undefined) {
			const row = rowOf(anchor.current.id);
			if (row)
				box.scrollTop += row.getBoundingClientRect().top - box.getBoundingClientRect().top - anchor.current.offset;
		}
		// A focused row that left the page hands its focus to the list.
		if (focused.current && document.activeElement === document.body) box.focus({ preventScroll: true });
	}, [from, to, rows.length]);
	const move = (to: number) => setStart(ids[Math.max(0, Math.min(to, ids.length - WINDOW))] ?? null);
	const onScroll = () => {
		const box = list.current;
		if (box === null) return;
		const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
		const top = box.getBoundingClientRect().top;
		const first = [...box.querySelectorAll<HTMLElement>("[data-slack-id]")].find(
			(row) => row.getBoundingClientRect().bottom > top,
		);
		if (first !== undefined)
			anchor.current = { id: first.dataset.slackId!, offset: first.getBoundingClientRect().top - top };
		stuck.current = atEnd && to === ids.length;
		if (stuck.current) setStart(null);
		else if (atEnd) move(from + STEP);
		else if (box.scrollTop < 200 && from > 0) move(from - STEP);
		else if (start === null && ids.length > WINDOW) setStart(ids[from]!);
	};
	// More than one page may arrive while the page was away: what lies between is read until it is whole.
	const [gaps, setGaps] = useState<readonly Gap[]>([]);
	const seenNewest = useRef<string>(undefined);
	useLayoutEffect(() => {
		const gap = gapOf(seenNewest.current, recent, more);
		seenNewest.current = recent[0]?.id;
		if (gap !== undefined) setGaps((now) => [...now, gap]);
	}, [recent, more]);
	const filling = useAction(held);
	const busy = useRef(false);
	useEffect(() => {
		const gap = gaps.find((each) => !each.stopped);
		if (gap === undefined || read === undefined || busy.current) return;
		const put = (next: Gap | undefined) =>
			setGaps((now) => now.flatMap((each) => (each.after === gap.after ? (next ?? []) : each)));
		if (gap.pages >= AUTO_PAGES) {
			put({ ...gap, stopped: true });
			return;
		}
		busy.current = true;
		filling.overlap(async (ctx) => {
			try {
				const page = await read.older({ before: gap.before }, ctx);
				for (const row of page.messages) known.current.set(row.id, row);
				setOlder((now) => ({ rows: [...(now?.rows ?? []), ...page.messages], more: now?.more ?? more }));
				busy.current = false;
				put(fill(gap, page.messages, page.more));
			} catch (error) {
				busy.current = false;
				put({ ...gap, stopped: true });
				throw error;
			}
		});
	}, [gaps, read, filling.overlap, more]);
	const loadOlder = async (ctx: Parameters<Parameters<typeof action.run>[0]>[0]) => {
		const page = await read!.older({ before: rows[0]!.id }, ctx);
		setOlder((now) => ({ rows: [...page.messages, ...(now?.rows ?? [])], more: page.more }));
		setStart(page.messages.at(-1)?.id ?? null);
	};
	// The message a link points at: older pages are read until it is there.
	const scrolled = useRef<string>(undefined);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `from` re-runs it once the window holds the row.
	useEffect(() => {
		if (focus === undefined || scrolled.current === focus) return;
		const found = rowOf(focus);
		const at = ids.indexOf(focus);
		if (found) {
			scrolled.current = focus;
			stuck.current = false;
			requestAnimationFrame(() => {
				found.scrollIntoView({ block: "center" });
				found.focus({ preventScroll: true });
			});
		} else if (at >= 0) {
			stuck.current = false;
			setStart(ids[Math.max(0, at - STEP)]!);
		} else if (hasMore && read !== undefined && rows[0] !== undefined && !action.pending) action.overlap(loadOlder);
	}, [focus, ids, from, rows, hasMore, read, action]);
	const write = held.can.write;
	const links = useLinks();
	const [quote, setQuote] = useState<{ readonly text: string; readonly nonce: number }>();
	const nameOf = (author: Message["author"]) =>
		author.kind === "person" && author.person === me.person && me.name !== "" ? { ...author, name: me.name } : author;
	/** The actions of one message; `under` is the message its thread started from. */
	const actionsOf = (message: Message, under: string) => {
		const author = message.author.kind === "agent" ? `@${message.author.name}` : nameOf(message.author).name;
		const [path, query] = links.href({ kind: "workspace", workspace }).split("?");
		return {
			copy: message.text,
			link: `${location.origin}${path}/-/message/${under}${query === undefined ? "" : `?${query}`}`,
			save:
				save === undefined ? undefined : () => save(`${quoteOf(`${author} in #${channel}`, message.text)}`.trim()),
			ask:
				write === undefined
					? undefined
					: () => setQuote({ text: quoteOf(author, message.text), nonce: Date.now() }),
		};
	};
	return (
		<>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: scrolling and focus keep the reader's place. */}
			<div
				className={styles.scroll}
				data-slack-loaded={rows.length}
				data-slack-messages=""
				onBlur={(event) => {
					if (event.relatedTarget !== null) focused.current = event.currentTarget.contains(event.relatedTarget);
				}}
				onFocus={() => {
					focused.current = true;
				}}
				onScroll={onScroll}
				onPointerOver={onPointerOver}
				ref={list}
				tabIndex={-1}
			>
				<div className={styles.messages}>
					{from > 0 ? (
						<Button data-slack-earlier="" hierarchy="tertiary" onClick={() => move(from - STEP)}>
							{t("showEarlier")}
						</Button>
					) : hasMore && read !== undefined && rows[0] !== undefined ? (
						<Button
							data-slack-older=""
							hierarchy="tertiary"
							onClick={() => action.run(loadOlder)}
							pending={action.pending}
						>
							{t("older")}
						</Button>
					) : null}
					{rows.length === 0 ? (empty ?? <p className={styles.empty}>{t("noMessages")}</p>) : null}
					<Days rows={visible}>
						{(row, head) => (
							<Fragment key={row.id}>
								{gaps.map((gap) =>
									row.id >= gap.before && (shown[ids.indexOf(row.id) - 1]?.id ?? "") < gap.before ? (
										<Missed
											gap={gap}
											key={gap.after}
											log={held}
											onLoad={() =>
												setGaps((now) =>
													now.map((each) =>
														each.after === gap.after ? { ...each, pages: 0, stopped: false } : each,
													),
												)
											}
										/>
									) : null,
								)}
								<Line
									actions={actionsOf(row, row.id)}
									at={row.at}
									author={nameOf(row.author)}
									head={
										head ||
										// Under an answer, say again who is speaking.
										(shown[ids.indexOf(row.id) - 1]?.threads.length ?? 0) > 0 ||
										gaps.some(
											(gap) =>
												row.id >= gap.before && (shown[ids.indexOf(row.id) - 1]?.id ?? "") < gap.before,
										)
									}
									id={row.id}
									text={row.text}
								>
									<EnvChip of={row.id} />
									<Attachments files={attached.filter((file) => file.message === row.id)} scope={workspace} />
									{row.author.kind === "agent" ? (
										<button
											className={styles.link}
											onClick={() =>
												onThread({
													handle: row.author.name,
													session: row.author.kind === "agent" ? row.author.session : null,
												})
											}
											type="button"
										>
											{t("openThread", row.author.name)}
										</button>
									) : null}
									{row.threads.map((thread) => (
										<Fragment key={`${thread.handle}${thread.session}`}>
											<Threads
												noModel={noModel}
												onOpen={onThread}
												summary={summaries.find((each) => each.session === thread.session)}
												thread={thread}
												working={thread.session !== null && activity.get(thread.session)?.working === true}
											/>
											{(answers.get(row.id) ?? [])
												.filter(
													(answer) =>
														answer.author.kind === "agent" && answer.author.session === thread.session,
												)
												.map((answer) => (
													<Answer actions={actionsOf(answer, row.id)} key={answer.id} message={answer} />
												))}
										</Fragment>
									))}
								</Line>
							</Fragment>
						)}
					</Days>
					{to < ids.length ? (
						<Button data-slack-later="" hierarchy="tertiary" onClick={() => move(from + STEP)}>
							{t("showLater")}
						</Button>
					) : null}
					<div ref={end} />
				</div>
			</div>
			{/* A refusal is said in its own words; a send that never arrived is said by the composer. */}
			<ErrorLine
				text={sending.error?.includes("slack: ") === false ? action.error : (sending.error ?? action.error)}
			/>
			{write === undefined ? null : (
				<Composer
					attach={uploads}
					failed={sending.error !== undefined}
					label={t("placeholder", channel)}
					pending={sending.pending}
					send={(text, sent, files, request) =>
						sending.run(async (ctx) => {
							const environment =
								picked.env === undefined ? {} : { environment: { id: picked.env.id, channel } };
							const words = { text, request, ...environment };
							await write.post(files.length > 0 ? { ...words, files } : words, ctx);
							picked.sent();
							environments.refresh();
							sent();
							stuck.current = true;
							setStart(null);
							end.current?.scrollIntoView({ block: "end" });
						})
					}
					quote={quote}
					tagging={tagging}
					extra={<EnvSelect choices={choices} onChange={picked.pick} value={picked.env?.id ?? ""} />}
					extraKey={picked.env?.id ?? ""}
				/>
			)}
		</>
	);
}

/** Where messages are not held: they are being read, or wait to be asked for. */
function Missed({ gap, log, onLoad }: { readonly gap: Gap; readonly log: LogHeld; readonly onLoad: () => void }) {
	const { t } = useMessages(messages);
	const [count, setCount] = useState<number>();
	const action = useAction(log);
	const ask = log.can.read?.missed;
	useEffect(() => {
		if (gap.stopped && ask !== undefined)
			action.overlap(async (ctx) => {
				setCount((await ask({ after: gap.after, before: gap.before }, ctx)).count);
			});
	}, [gap, ask, action.overlap]);
	return (
		<div className={styles.missed} data-slack-missed="">
			{gap.stopped ? (
				<Button hierarchy="secondary" onClick={onLoad}>
					{t("loadMissed", count ?? 0)}
				</Button>
			) : (
				<span className={styles.note}>{t("loadingMissed")}</span>
			)}
		</div>
	);
}

/** The rows shown on their own, and under each asking message the latest answer of each of its threads. */
export function attach(rows: readonly Message[]) {
	const origin = new Map(
		rows.flatMap((row) => row.threads.flatMap((thread) => (thread.session ? [[thread.session, row.id]] : []))),
	);
	const latest = new Map<string, Message>();
	const shown: Message[] = [];
	for (const row of rows) {
		if (row.author.kind === "agent" && origin.has(row.author.session)) latest.set(row.author.session, row);
		else shown.push(row);
	}
	const answers = new Map<string, Message[]>();
	for (const [session, row] of latest) {
		const at = origin.get(session as never)!;
		answers.set(at, [...(answers.get(at) ?? []), row]);
	}
	return { shown, answers };
}

/** An agent's final answer under the message that asked for it: four lines, the rest a press away. */
function Answer({
	message,
	actions,
}: {
	readonly message: Message;
	readonly actions: Parameters<typeof MessageActions>[0];
}) {
	const { t } = useMessages(messages);
	const press = useLongPress();
	const text = useRef<HTMLDivElement>(null);
	const [open, setOpen] = useState(false);
	const [long, setLong] = useState(false);
	useEffect(() => {
		const element = text.current;
		if (element === null) return;
		const measure = () => setLong((now) => now || element.scrollHeight > element.clientHeight + 1);
		const watch = new ResizeObserver(measure);
		watch.observe(element);
		return () => watch.disconnect();
	}, []);
	return (
		<div
			className={styles.answer}
			data-slack-answer={message.author.name}
			{...press}
			// biome-ignore lint/a11y/noNoninteractiveTabindex: focus shows its actions.
			tabIndex={0}
		>
			<Avatar handle={message.author.name} />
			<div className={styles.messageBody}>
				<div className={styles.meta}>
					<strong>@{message.author.name}</strong>
					<time dateTime={new Date(message.at).toISOString()}>{whenOf(message.at)}</time>
				</div>
				<div className={open ? undefined : styles.clamp} ref={text}>
					<Body agent text={message.text} />
				</div>
				{long ? (
					<button aria-expanded={open} className={styles.link} onClick={() => setOpen(!open)} type="button">
						{open ? t("showLess") : t("showMore")}
					</button>
				) : null}
			</div>
			<MessageActions {...actions} />
		</div>
	);
}

/** Under a message that tagged an agent: its thread, and why it can't answer when it can't. */
function Threads({
	thread,
	noModel,
	onOpen,
	summary,
	working,
}: {
	readonly thread: Thread;
	readonly noModel: boolean;
	readonly onOpen: (thread: Thread) => void;
	readonly summary: ThreadSummary | undefined;
	readonly working: boolean;
}) {
	const { t } = useMessages(messages);
	const { handle, session } = thread;
	const progress = useProgress();
	const feed = useHeld(SlackFeed, session === null ? undefined : { session }, ["approvals", "doing"]);
	const live = feed.kind === "ready" ? feed.held.data : undefined;
	const asking = live?.approvals.some((each) => each.status === "open") === true;
	if (session === null)
		return <p className={styles.note}>{handle === ADMIN_ALIAS ? t("noAdmin") : t("cantStart", handle)}</p>;
	return (
		<div className={styles.thread}>
			<ThreadRow
				handle={handle}
				onOpen={() => onOpen(thread)}
				progress={noModel && !working ? t("waitingModel") : progress(live?.doing, asking, working)}
				summary={summary}
				working={working}
			/>
			<ThreadApprovals handle={handle} session={session} />
		</div>
	);
}
