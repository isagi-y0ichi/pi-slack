// What a person is asked and told: the form of a call that asks first, the rows it shows under a message, and the
// inbox.
import type { PersonId, RequestId, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	type RequestFormProps,
	useAction,
	useHeld,
	useMe,
	useMessages,
	useRequest,
} from "@earendil-works/pi-roam/v1/web";
import { type MouseEvent, useRef, useState } from "react";
import styles from "./app.module.css";
import { actOf } from "./args.ts";
import { Avatar } from "./avatar-view.tsx";
import { CallCard, useWants } from "./call-card.tsx";
import type { Thread } from "./contract.ts";
import { type Item, REASON_MAX, SlackDesk, SlackFeed } from "./contract-live.ts";
import type { Channel } from "./data.ts";
import { messages } from "./messages.ts";
import { inOrder } from "./order.ts";
import { timeOf, whenOf } from "./said.tsx";
import { useStill } from "./still.ts";

type Input = { readonly agent: string; readonly tool: string; readonly arguments: string };

/** The form wherever the request shows: the call, then Deny and Approve. */
export function ApprovalForm({
	input,
	canAnswer,
	status,
	pending,
	failed,
	answer,
}: RequestFormProps<Input, { allow: boolean; reason?: string }>) {
	const { t } = useMessages(messages);
	const [reason, setReason] = useState("");
	const [moved, setMoved] = useState(false);
	const buttons = useRef<HTMLDivElement>(null);
	const still = useStill(buttons);
	const decide = (event: MouseEvent, value: { allow: boolean; reason?: string }) => {
		const aimed = still(event);
		setMoved(!aimed);
		if (aimed) void answer(value);
	};
	return (
		<div className={styles.approval} data-slack-approval={input.tool}>
			<CallCard args={input.arguments} tool={input.tool} />
			{status !== "open" ? null : (
				<div className={styles.decide} ref={buttons}>
					<span className={styles.aside}>{canAnswer ? t("onceOnly") : t("cannotDecide")}</span>
					{canAnswer ? (
						<>
							<input
								aria-label={t("denyReason")}
								className={styles.reason}
								data-slack-reason=""
								disabled={pending}
								maxLength={REASON_MAX}
								onChange={(event) => setReason(event.target.value)}
								placeholder={t("denyReason")}
								value={reason}
							/>
							<button
								className={styles.secondary}
								data-slack-deny=""
								disabled={pending}
								onClick={(event) =>
									decide(
										event,
										reason.trim() === "" ? { allow: false } : { allow: false, reason: reason.trim() },
									)
								}
								type="button"
							>
								{t("deny")}
							</button>
							<button
								className={styles.primary}
								data-slack-approve=""
								disabled={pending}
								onClick={(event) => decide(event, { allow: true })}
								type="button"
							>
								{t("approve")}
							</button>
						</>
					) : null}
				</div>
			)}
			{moved && status === "open" ? (
				<output className={styles.warning} data-slack-moved="">
					{t("cardMoved")}
				</output>
			) : null}
			{failed ? <span className={styles.warning}>{t("decideFailed")}</span> : null}
		</div>
	);
}

/** An open request's form, outside Pi Roam's own places. */
function Ask({ request }: { readonly request: string }) {
	const held = useRequest(request as RequestId);
	return held.view === undefined ? null : held.renderForm();
}

/** The calls of a thread waiting for a person, under the message that started it. */
export function ThreadApprovals({ session, handle }: { readonly session: SessionId; readonly handle: string }) {
	const wants = useWants();
	const hold = useHeld(SlackFeed, { session }, ["approvals"]);
	if (hold.kind !== "ready") return null;
	// Oldest first: one asked for later comes below, and moves no button that is already there.
	const open = hold.held.data.approvals.filter((each) => each.status === "open");
	return inOrder(open, () => true).map((each) => (
		<div className={styles.asking} data-slack-asking={handle} key={each.request}>
			<div className={styles.askingHead}>
				<Avatar handle={handle} />
				<strong>{wants(actOf(each.tool), handle, each.tool)}</strong>
				<time dateTime={new Date(each.at).toISOString()}>{timeOf(each.at)}</time>
			</div>
			<Ask request={each.request} />
		</div>
	));
}

/** The reader's inbox: their items, what waits for a decision first and oldest first, the rest newest first, and the agents' colours. */
export function useDesk() {
	const me = useMe();
	const person = me !== undefined && "person" in me ? (me.person as PersonId) : undefined;
	const hold = useHeld(SlackDesk, person === undefined ? undefined : { person }, ["items", "earlier", "tones"]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const waits = (item: Item) => item.kind === "approval" && item.outcome === "";
	const items = held === undefined ? [] : inOrder(held.data.items, waits);
	return { held, items, tones: held?.data.tones, earlier: held?.data.earlier === true };
}
export type Desk = ReturnType<typeof useDesk>;

export const needsYou = (item: Item) => item.kind !== "finished" && item.outcome === "";
export const unreadCount = (items: readonly Item[]) => items.filter((item) => !item.read && needsYou(item)).length;

export function useSentence() {
	const { t } = useMessages(messages);
	const words = {
		approval: "itemApproval",
		asked: "itemAsked",
		failed: "itemFailed",
		finished: "itemFinished",
		cap: "itemCap",
	} as const;
	const wants = useWants();
	return (item: Item) =>
		item.kind === "approval"
			? wants(actOf(item.tool), item.agent, item.tool)
			: t(words[item.kind], item.agent, item.tool);
}

function Outcome({ item }: { readonly item: Item }) {
	const { t } = useMessages(messages);
	if (item.outcome === "") return null;
	const word = { approved: "approved", denied: "denied", stopped: "stopped", resolved: "resolved" } as const;
	return (
		<span className={styles.badge} data-slack-outcome="">
			{t(word[item.outcome])} {timeOf(item.resolved)}
		</span>
	);
}

/** `""`: a direct message's. */
type OpenItem = (channel: WorkspaceId | "", thread: Thread, origin: string) => void;

export function ItemRow({
	item,
	channels,
	onOpen,
}: {
	readonly item: Item;
	readonly channels: readonly Channel[];
	readonly onOpen: OpenItem;
}) {
	const { t } = useMessages(messages);
	const sentence = useSentence();
	const channel = channels.find((each) => each.id === item.channel);
	const open = () => {
		const where = item.channel === "" ? "" : channel?.id;
		if (where !== undefined) onOpen(where, { handle: item.agent, session: item.session as SessionId }, item.origin);
	};
	return (
		<article className={styles.item} data-slack-item={item.kind} data-unread={item.read ? undefined : ""}>
			<Avatar handle={item.agent} />
			<div className={styles.itemBody}>
				<div className={styles.itemLine}>
					<span className={styles.itemText}>{sentence(item)}</span>
					<time dateTime={new Date(item.at).toISOString()}>{whenOf(item.at)}</time>
				</div>
				<div className={styles.itemLine}>
					<span className={styles.aside}>
						{item.channel === "" ? t("directMessage") : channel === undefined ? "" : `#${channel.name}`}
					</span>
					<button className={styles.link} onClick={open} type="button">
						{t("openItem")}
					</button>
					<Outcome item={item} />
				</div>
				{item.kind === "approval" && item.outcome === "" ? (
					<div className={styles.itemAsk}>
						<Ask request={item.request} />
					</div>
				) : null}
			</div>
		</article>
	);
}

const FILTERS = ["all", "needs", "finished"] as const;

export function InboxView({
	desk,
	channels,
	onOpen,
}: {
	readonly desk: Desk;
	readonly channels: readonly Channel[];
	readonly onOpen: OpenItem;
}) {
	const { t } = useMessages(messages);
	const action = useAction(desk.held);
	const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");
	const names = { all: "filterAll", needs: "filterNeeds", finished: "filterFinished" } as const;
	const shown = desk.items.filter((item) =>
		filter === "all" ? true : filter === "needs" ? needsYou(item) : item.kind === "finished",
	);
	return (
		<>
			<div className={styles.inboxBar}>
				<div className={styles.tabs} role="tablist">
					{FILTERS.map((each) => (
						<button
							aria-selected={each === filter}
							className={styles.tab}
							data-slack-filter={each}
							key={each}
							onClick={() => setFilter(each)}
							role="tab"
							type="button"
						>
							{t(names[each])}
						</button>
					))}
				</div>
				<button
					className={styles.link}
					data-slack-read-all=""
					onClick={() =>
						action.run(async (ctx) => {
							await desk.held?.plain.readAll({}, ctx);
						})
					}
					type="button"
				>
					{t("markAllRead")}
				</button>
			</div>
			<div className={styles.scroll} data-slack-inbox="">
				{shown.length === 0 ? <p className={styles.empty}>{t("inboxEmpty")}</p> : null}
				{shown.map((item) => (
					<ItemRow channels={channels} item={item} key={item.id} onOpen={onOpen} />
				))}
				{desk.earlier ? <p className={styles.note}>{t("inboxEarlier")}</p> : null}
			</div>
			<p className={styles.inboxFoot}>{t("inboxFoot")}</p>
		</>
	);
}

/** `in:#inbox`: the reader's items holding every word, `from:` naming the agent. */
export function InboxSearch({
	desk,
	channels,
	onOpen,
	query,
}: {
	readonly desk: Desk;
	readonly channels: readonly Channel[];
	readonly onOpen: OpenItem;
	readonly query: string;
}) {
	const { t } = useMessages(messages);
	const sentence = useSentence();
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	const shown = desk.items.filter((item) => {
		const text = `${sentence(item)} #${channels.find((each) => each.id === item.channel)?.name ?? ""}`.toLowerCase();
		return words.every((word) =>
			word.startsWith("from:") ? word.slice(5).replace("@", "") === item.agent : text.includes(word),
		);
	});
	return (
		<div className={styles.scroll} data-slack-results="">
			<p className={styles.note}>
				{t("results", shown.length)}
				{desk.earlier ? ` · ${t("inboxEarlier")}` : ""}
			</p>
			{shown.map((item) => (
				<ItemRow channels={channels} item={item} key={item.id} onOpen={onOpen} />
			))}
		</div>
	);
}
