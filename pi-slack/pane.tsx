// The side pane: beside a channel, a direct message or the notes. Its open state and tab are kept per place.
import { Button, IconButton, Menu } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ArrowBackIcon,
	CloseIcon,
	ErrorLine,
	useAction,
	useLinks,
	useMessages,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useRef, useState } from "react";
import styles from "./app.module.css";
import { Attachments, useFiles } from "./attach.tsx";
import { Avatar } from "./avatar-view.tsx";
import { LINK } from "./body.tsx";
import type { AgentRow, Note, Thread } from "./contract.ts";
import { type Channel, type Office, useRoster, useSummaries } from "./data.ts";
import { DataActions } from "./data-actions.tsx";
import { ThreadEnvironment } from "./env-web.tsx";
import { AddMembers } from "./members.tsx";
import { messages } from "./messages.ts";
import { Conversation } from "./thread.tsx";
import { ThreadHead } from "./threads.tsx";
import { AgentTools, ChannelTools } from "./tools.tsx";
import { type Row, WorkTab } from "./work.tsx";

export type Tab = "details" | "tools" | "files" | "work" | "thread";

export type PaneState = { readonly open: boolean; readonly tab: Tab };

/** The pane's state at `place`, remembered in this browser. */
export function usePane(place: string, narrow: boolean) {
	const [states, setStates] = useState<Record<string, PaneState>>({});
	const key = `isagi.slack.pane:${place}`;
	const stored = () => {
		try {
			return JSON.parse(localStorage.getItem(key) ?? "null") as PaneState | null;
		} catch {
			return null;
		}
	};
	// A phone's pane covers the page: it starts closed there.
	const kept = states[place] ?? (narrow ? null : stored()) ?? { open: !narrow, tab: "details" as Tab };
	/** Opens the pane of another place on a tab, before going there. */
	const setAt = (other: string, value: PaneState) => {
		localStorage.setItem(`isagi.slack.pane:${other}`, JSON.stringify(value));
		setStates((now) => ({ ...now, [other]: value }));
	};
	const set = (next: Partial<PaneState>) => {
		const value = { ...kept, ...next };
		localStorage.setItem(key, JSON.stringify(value));
		setStates((now) => ({ ...now, [place]: value }));
	};
	return { ...kept, set, setAt };
}

const TAB_LABELS = { details: "details", tools: "tools", files: "files", work: "work", thread: "thread" } as const;

export function Pane({
	tabs,
	tab,
	onTab,
	onClose,
	narrow,
	children,
}: {
	readonly tabs: readonly Tab[];
	readonly tab: Tab;
	readonly onTab: (tab: Tab) => void;
	readonly onClose: () => void;
	readonly narrow: boolean;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	return (
		<aside aria-label={t("sidePane")} className={styles.right} data-slack-pane="">
			<header className={styles.header}>
				{narrow ? (
					<IconButton aria-label={t("back")} onClick={onClose}>
						<ArrowBackIcon />
					</IconButton>
				) : null}
				<div className={styles.tabs} role="tablist">
					{tabs.map((each) => (
						<button
							aria-selected={each === tab}
							className={styles.tab}
							key={each}
							onClick={() => onTab(each)}
							role="tab"
							type="button"
						>
							{t(TAB_LABELS[each])}
						</button>
					))}
				</div>
				{narrow ? null : (
					<IconButton aria-label={t("close")} onClick={onClose}>
						<CloseIcon />
					</IconButton>
				)}
			</header>
			{children}
		</aside>
	);
}

type ChannelPaneProps = {
	/** Changes when a new message arrives. */
	readonly stamp: string;
	readonly tab: Tab;
	readonly channel: Channel;
	readonly channels: readonly Channel[];
	readonly office: Office;
	readonly pi: WorkspaceId;
	readonly thread: Thread | undefined;
	readonly work: readonly Row[];
	readonly onThread: (thread: Thread) => void;
	readonly onAgent: (member: string) => void;
	readonly onMessage: ((member: string) => void) | undefined;
};

export function ChannelPane(props: ChannelPaneProps) {
	const { tab, channel, channels, office, pi, thread, onAgent, work, onThread, stamp } = props;
	const { t } = useMessages(messages);
	const links = useLinks();
	const { held, roster } = useRoster(channel.id);
	const things = useThings(channel.id);
	const summaries = useSummaries(channel.id);
	const edit = held?.can.edit;
	const [adding, setAdding] = useState(false);
	const action = useAction(held);
	const members = office.agents.filter((agent) => roster?.members.includes(agent.id));
	if (tab === "thread" && thread?.session != null)
		return (
			<div className={styles.pane}>
				<ThreadHead handle={thread.handle} summary={summaries.find((each) => each.session === thread.session)} />
				<ThreadEnvironment
					admin={roster?.admin ?? null}
					channel={{ id: channel.id, name: channel.name }}
					member={office.agents.find((each) => each.handle === thread.handle)?.id ?? ""}
					session={thread.session}
				/>
				<Conversation key={thread.session} session={thread.session} />
			</div>
		);
	if (tab === "work") return <WorkTab onOpen={onThread} rows={work} />;
	if (tab === "tools")
		return (
			<div className={styles.scroll}>
				<ChannelTools channel={channel} channels={channels} office={office} pi={pi} />
				<p className={styles.note}>{t("toolsNote")}</p>
			</div>
		);
	if (tab === "files") {
		const own =
			things.kind === "ready"
				? things.rows.filter(
						(row) => row.from === null && !row.hidden && !row.fixed && !row.kind.startsWith("isagi.slack."),
					)
				: [];
		return (
			<div className={styles.scroll}>
				<h3 className={styles.heading}>{t("attached")}</h3>
				<p className={styles.note} data-slack-files-info="">
					{t("filesInfo")}
				</p>
				<Attached scope={channel.id} stamp={stamp} />
				<h3 className={styles.heading}>{t("channelFiles")}</h3>
				{own.length === 0 ? <p className={styles.empty}>{t("noFiles")}</p> : null}
				{own.map((row) => (
					<div className={styles.row} key={row.thing}>
						{row.name}
					</div>
				))}
				<AgentFiles agents={members} />
			</div>
		);
	}
	return (
		<div className={styles.scroll} data-slack-details="">
			<h3 className={styles.heading}>{t("members")}</h3>
			{members.length === 0 ? <p className={styles.empty}>{t("noMembers")}</p> : null}
			{members.map((agent) => (
				<MemberRow
					admin={roster?.admin === agent.id}
					agent={agent}
					busy={work.some(
						(row) => row.run.handle === agent.handle && (row.state === "working" || row.state === "approval"),
					)}
					key={agent.id}
					onAdmin={
						edit === undefined
							? undefined
							: () =>
									action.run(async (ctx) => {
										await edit.setAdmin({ member: agent.id }, ctx);
									})
					}
					onMessage={props.onMessage === undefined ? undefined : () => props.onMessage?.(agent.id)}
					onProfile={() => onAgent(agent.id)}
					onRemove={
						edit === undefined
							? undefined
							: () =>
									action.run(async (ctx) => {
										await edit.remove({ member: agent.id }, ctx);
									})
					}
				/>
			))}
			<ErrorLine text={action.error} />
			<div className={styles.buttons}>
				{edit === undefined ? null : <Button onClick={() => setAdding(true)}>{t("addMembers")}</Button>}
				<Button
					hierarchy="secondary"
					onClick={() => links.open({ kind: "workspace", workspace: channel.id }, { kind: "settings" })}
				>
					{t("channelSettings")}
				</Button>
			</div>
			<DataActions id={channel.id} kind="channel" name={`#${channel.name}`} office={office} />
			{adding && edit !== undefined ? (
				<AddMembers
					agents={office.agents.filter((agent) => !roster?.members.includes(agent.id))}
					onAdd={(ids) => {
						setAdding(false);
						action.run(async (ctx) => {
							await edit.add({ members: ids }, ctx);
						});
					}}
					onClose={() => setAdding(false)}
				/>
			) : null}
		</div>
	);
}

/** One member: who, what for, and a menu of what can be done. Removing the admin or a busy agent asks first. */
function MemberRow({
	agent,
	admin,
	busy,
	onAdmin,
	onRemove,
	onProfile,
	onMessage,
}: {
	readonly agent: AgentRow;
	readonly admin: boolean;
	readonly busy: boolean;
	readonly onAdmin: (() => void) | undefined;
	readonly onRemove: (() => void) | undefined;
	readonly onProfile: () => void;
	readonly onMessage: (() => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const [asking, setAsking] = useState(false);
	const trigger = useRef<HTMLDivElement>(null);
	const close = () => {
		setAsking(false);
		requestAnimationFrame(() => trigger.current?.querySelector("button")?.focus());
	};
	return (
		<div className={styles.memberRow} data-slack-member={agent.handle}>
			<Avatar handle={agent.handle} />
			<span className={styles.memberWho}>
				<span>
					<strong>@{agent.handle}</strong>
					{admin ? <span className={styles.badge}>{t("admin")}</span> : null}
				</span>
				<span className={styles.memberRole} title={agent.role}>
					{agent.role}
				</span>
			</span>
			<div ref={trigger}>
				<Menu.Root>
					<Menu.Trigger
						data-slack-member-menu={agent.handle}
						render={<IconButton aria-label={t("memberActions", agent.handle)} />}
					>
						<span aria-hidden="true">⋯</span>
					</Menu.Trigger>
					<Menu.Portal>
						<Menu.Positioner align="end" sideOffset={4}>
							<Menu.Popup data-slack-member-popup="">
								<Menu.Item onClick={onProfile}>{t("openProfile")}</Menu.Item>
								{onMessage === undefined ? null : <Menu.Item onClick={onMessage}>{t("openDm")}</Menu.Item>}
								{onAdmin === undefined || admin ? null : (
									<Menu.Item onClick={onAdmin}>{t("makeAdmin")}</Menu.Item>
								)}
								{onRemove === undefined ? null : (
									<Menu.Item onClick={() => (admin || busy ? setAsking(true) : onRemove())}>
										{t("remove")}
									</Menu.Item>
								)}
							</Menu.Popup>
						</Menu.Positioner>
					</Menu.Portal>
				</Menu.Root>
			</div>
			{asking ? (
				<div className={styles.confirm} data-slack-remove="" role="alertdialog">
					<span>{busy ? t("removeBusy", agent.handle) : t("removeAdmin", agent.handle)}</span>
					<div className={styles.formEnd}>
						<button className={styles.link} onClick={close} ref={(element) => element?.focus()} type="button">
							{t("cancel")}
						</button>
						<button
							className={styles.primary}
							data-slack-remove-yes=""
							onClick={() => {
								setAsking(false);
								onRemove?.();
							}}
							type="button"
						>
							{t("remove")}
						</button>
					</div>
				</div>
			) : null}
		</div>
	);
}

/** The files sent in a channel or kept in notes, newest first. */
function Attached({ scope, stamp }: { readonly scope: string; readonly stamp: string }) {
	const { t } = useMessages(messages);
	const files = [...useFiles(scope, stamp)].reverse();
	return (
		<div className={styles.paneFiles} data-slack-pane-files="">
			{files.length === 0 ? <p className={styles.empty}>{t("noFiles")}</p> : null}
			<Attachments files={files} scope={scope} />
		</div>
	);
}

function AgentFiles({ agents }: { readonly agents: readonly AgentRow[] }) {
	const { t } = useMessages(messages);
	const files = agents.flatMap((agent) => agent.files.map((file) => ({ agent: agent.handle, file })));
	return (
		<>
			<h3 className={styles.heading}>{t("agents")}</h3>
			{files.length === 0 ? <p className={styles.empty}>{t("noFiles")}</p> : null}
			{files.map(({ agent, file }) => (
				<div className={styles.row} key={`${agent}:${file}`}>
					<span className={styles.grow}>{file}</span>
					<span className={styles.aside}>@{agent}</span>
				</div>
			))}
			<p className={styles.note}>{t("filesGuidance")}</p>
		</>
	);
}

export function AgentPane({
	tab,
	agent,
	office,
	pi,
	onAgent,
	channels,
}: {
	readonly channels: readonly Channel[];
	readonly tab: Tab;
	readonly agent: AgentRow;
	readonly office: Office;
	readonly pi: WorkspaceId;
	readonly onAgent: (member: string) => void;
}) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.scroll}>
			{tab === "tools" ? (
				<AgentTools agent={agent.id} channels={channels} office={office} pi={pi} />
			) : tab === "files" ? (
				<AgentFiles agents={[agent]} />
			) : (
				<>
					<div className={styles.member}>
						<button className={styles.who} onClick={() => onAgent(agent.id)} type="button">
							<Avatar handle={agent.handle} />@{agent.handle}
						</button>
					</div>
					<p className={styles.value}>{agent.role}</p>
					<h3 className={styles.heading}>{t("skills")}</h3>
					{agent.skills.map((skill) => (
						<p className={styles.value} key={skill}>
							{skill}
						</p>
					))}
					<p className={styles.note}>{t("skillsGuidance")}</p>
				</>
			)}
		</div>
	);
}

/** The notes' pane: the links written down in them. */
export function NotesPane({ notes }: { readonly notes: readonly Note[] }) {
	const { t } = useMessages(messages);
	const links = [...new Set(notes.flatMap((note) => note.text.match(LINK) ?? []))];
	return (
		<div className={styles.scroll}>
			<h3 className={styles.heading}>{t("attached")}</h3>
			<Attached scope="notes" stamp={notes.map((note) => note.id).join()} />
			<h3 className={styles.heading}>{t("links")}</h3>
			{links.length === 0 ? <p className={styles.empty}>{t("noLinks")}</p> : null}
			{links.map((link) => (
				<a className={styles.row} href={link} key={link} rel="noreferrer" target="_blank">
					<span className={styles.grow}>{link}</span>
				</a>
			))}
		</div>
	);
}
