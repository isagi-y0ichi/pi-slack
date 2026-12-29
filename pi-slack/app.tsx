// The app: search on top; channels, direct messages and pages on the left; the open one in the middle; its side pane
// on the right. A phone shows one column at a time.
import { Button, IconButton, Input, Text } from "@earendil-works/elanor-react";
import {
	type ChildRow,
	compareNames,
	idOf,
	mayMake,
	PI_WORKSPACE,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	type AppProps,
	ArrowBackIcon,
	BuildIcon,
	ErrorLine,
	GroupIcon,
	InfoIcon,
	PageConnection,
	useAction,
	useLinks,
	useMe,
	useMessages,
	useNarrowViewport,
	useRegistry,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import { firstOffered, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { markOf } from "@earendil-works/pi-roam/v1/web/sessions";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import styles from "./app.module.css";
import { Avatar, Initial, Tones } from "./avatar-view.tsx";
import { Channel as ChannelKind, LogKind, MemberKind, SeenAt, type Thread } from "./contract.ts";
import { type Channel, type Office, useActivity, useOffice, useRoster } from "./data.ts";
import { DataActions } from "./data-actions.tsx";
import { Environments, EnvironmentsPage, ThreadEnvironment, useKnownEnvironments } from "./env-web.tsx";
import { ENVIRONMENT } from "./grants.ts";
import { type Density, HelpPage } from "./help.tsx";
import { KEYS } from "./keys.ts";
import { InboxSearch, InboxView, unreadCount, useDesk } from "./live.tsx";
import { LoadState } from "./load-state.tsx";
import { Messages } from "./log.tsx";
import { messages } from "./messages.ts";
import { NotesView, useNotes } from "./notes.tsx";
import { AgentPane, ChannelPane, NotesPane, Pane, type Tab, usePane } from "./pane.tsx";
import { Profile, Registry, useChannelsOf } from "./registry.tsx";
import { pieceOf, type SlackRoute } from "./route.ts";
import { Results, SearchField } from "./search.tsx";
import { type AddStarter, type Step, Steps } from "./start.tsx";
import { Conversation } from "./thread.tsx";
import { ToolsPage } from "./tools.tsx";
import { type Row, runningIn, useWork } from "./work.tsx";

/** What the app reads of Pi. */
const PI_READ = ["children", "makes", "info"] as const;

type View =
	| { readonly kind: "channel"; readonly channel: string | undefined }
	| { readonly kind: "dm"; readonly member: string }
	| { readonly kind: "notes" }
	| { readonly kind: "inbox" }
	| { readonly kind: "agents" }
	| { readonly kind: "profile"; readonly member: string }
	| { readonly kind: "tools" | "environments" | "help" }
	| { readonly kind: "search"; readonly query: string };

export function SlackScreen(props: AppProps<SlackRoute>) {
	const pi = useWorkspace(PI_WORKSPACE, PI_READ);
	if (pi.kind === "loading") return <LoadState />;
	if (pi.kind === "failed") return <LoadState error={pi.error} />;
	if (pi.kind !== "ready") return <LoadState error="" />;
	return <Shell {...props} held={pi.held} />;
}

type PiHeld = Extract<ReturnType<typeof useWorkspace<typeof PI_READ>>, { kind: "ready" }>["held"];

/** The newest message's time of a channel, for its unread dot. */
function Latest({ channel, onLatest }: { readonly channel: WorkspaceId; readonly onLatest: (at: number) => void }) {
	const logs = useThings(channel, { kind: LogKind });
	const log = logs.kind === "ready" ? logs.rows.find((row) => row.from === null) : undefined;
	return log === undefined ? null : <LatestOf channel={channel} log={idOf(LogKind, log)!} onLatest={onLatest} />;
}

const RECENT = ["recent"] as const;

function LatestOf({
	channel,
	log,
	onLatest,
}: {
	readonly channel: WorkspaceId;
	readonly log: Parameters<typeof Messages>[0]["log"];
	readonly onLatest: (at: number) => void;
}) {
	const hold = useThing(LogKind, channel, log, RECENT);
	const at = hold.kind === "ready" ? hold.held.data.recent[0]?.at : undefined;
	useEffect(() => {
		if (at !== undefined) onLatest(at);
	}, [at, onLatest]);
	return null;
}

function Shell({ held, path, route }: AppProps<SlackRoute> & { readonly held: PiHeld }) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const links = useLinks();
	const pi = held.data.info.workspace;
	const office = useOffice(pi);
	const environments = useKnownEnvironments(office);
	const making = useAction(held);
	const rows: readonly ChildRow[] = held.data.children.rows;
	const channels: readonly (Channel & { readonly row: ChildRow })[] = rows
		.filter((row) => row.kind === ChannelKind.name)
		.sort(compareNames)
		.map((row) => ({
			id: row.workspace,
			name: row.name,
			seen: Number((row as { presence?: { marks?: Record<string, number> } }).presence?.marks?.[SeenAt.name] ?? 0),
			row,
		}));
	const onPath = path.findLast((row) => row.kind === ChannelKind.name)?.workspace;
	const [view, setView] = useState<View>({ kind: "channel", channel: onPath });
	const [listOpen, setListOpen] = useState(false);
	const [thread, setThread] = useState<Thread>();
	const [focus, setFocus] = useState<string>();
	const [searching, setSearching] = useState(false);
	const desk = useDesk();
	const [work, setWork] = useState<readonly Row[]>([]);
	const tones = useMemo(
		() =>
			new Map(
				office.agents.flatMap((each) => {
					const found = desk.tones?.find((one) => one.member === each.id);
					return found === undefined ? [] : [[each.handle, found.tone] as const];
				}),
			),
		[office.agents, desk.tones],
	);
	// An agent without a kept colour is given one.
	const settle = desk.held?.plain.settle;
	const unsettled =
		desk.tones !== undefined && office.agents.some((each) => !desk.tones!.some((one) => one.member === each.id));
	const deskAction = useAction(desk.held);
	useEffect(() => {
		if (unsettled && settle !== undefined)
			deskAction.overlap(async (ctx) => {
				await settle({}, ctx);
			});
	}, [unsettled, settle, deskAction.overlap]);
	const current =
		view.kind === "channel" ? (channels.find((channel) => channel.id === view.channel) ?? channels[0]) : undefined;
	const agent =
		view.kind === "dm" || view.kind === "profile" ? office.agents.find((each) => each.id === view.member) : undefined;

	// The reader's direct messages, and opening one.
	const use = office.held?.can.use;
	const action = useAction(office.held);
	const listing = useAction(office.held);
	const [dms, setDms] = useState<readonly { readonly member: string; readonly session: SessionId }[]>([]);
	useEffect(() => {
		if (use === undefined) return;
		listing.overlap(async (ctx) => {
			const listed = await use.dms({}, ctx);
			// One opened while the list was on its way stays.
			setDms((now) => [...listed, ...now.filter((one) => !listed.some((each) => each.member === one.member))]);
		});
	}, [use, listing.overlap]);
	/** The addresses this page asked for, oldest first: their arrival moves nothing, for the page is already past it. */
	const going = useRef<string[]>([]);
	const at = pieceOf(route.value).join("/") || (onPath ?? "");
	const expect = (key: string) => {
		if (key !== (going.current.at(-1) ?? at)) going.current.push(key);
	};
	const goTo = (channel: WorkspaceId) => {
		expect(channel);
		links.open({ kind: "workspace", workspace: channel });
	};
	const goPage = (page: SlackRoute) => {
		expect(pieceOf(page).join("/"));
		route.go(page);
	};
	const open = (next: View) => {
		setView(next);
		// The address keeps up with the app's own pages, so that going to one from ⌘K is a move from where it is.
		if (
			next.kind === "notes" ||
			next.kind === "inbox" ||
			next.kind === "tools" ||
			next.kind === "agents" ||
			next.kind === "environments" ||
			next.kind === "help"
		)
			goPage({ page: next.kind });
		if (next.kind === "dm") goPage({ page: "dm", member: next.member });
		setThread(undefined);
		setFocus(undefined);
		setSearching(false);
		setListOpen(false);
	};
	const openChannel = (channel: Channel) => {
		open({ kind: "channel", channel: channel.id });
		goTo(channel.id);
	};
	const [reveal, setReveal] = useState<{ readonly member: string; readonly entry: number }>();
	const message = (member: string) => {
		open({ kind: "dm", member });
		ensureDm(member);
	};
	const ensureDm = (member: string) => {
		if (dms.some((each) => each.member === member) || use === undefined) return;
		action.run(async (ctx) => {
			const { session } = await use.openDm({ member: member as never }, ctx);
			setDms((now) => [...now.filter((each) => each.member !== member), { member, session }]);
		});
	};

	// What the address names shows, on arriving and at every move of it (⌘K, Back).
	const piece = pieceOf(route.value).join("/");
	// biome-ignore lint/correctness/useExhaustiveDependencies: only a move of the address changes the view here.
	useEffect(() => {
		const own = going.current.indexOf(piece || (onPath ?? ""));
		// One of our own, late: those asked for before it never come. Any other move (⌘K, Back) forgets them all.
		going.current = own < 0 ? [] : going.current.slice(own + 1);
		if (own >= 0) return;
		const to = route.value;
		if (to.page === "message") setFocus(to.message);
		setView(
			to.page === "dm"
				? { kind: "dm", member: to.member }
				: to.page === "" || to.page === "message"
					? { kind: "channel", channel: onPath }
					: { kind: to.page },
		);
		setListOpen(false);
	}, [piece, onPath]);
	// A direct message arrived at by its address is opened too.
	const arrived = view.kind === "dm" ? view.member : undefined;
	// biome-ignore lint/correctness/useExhaustiveDependencies: once per member, when it can be asked.
	useEffect(() => {
		if (arrived !== undefined) ensureDm(arrived);
	}, [arrived, use]);

	const saving = useAction(office.held);
	const [latest, setLatest] = useState<Record<string, number>>({});
	const onLatest = useCallback((id: string, at: number) => {
		setLatest((now) => (now[id] === at ? now : { ...now, [id]: at }));
	}, []);

	const mine = useMe();
	const me = mine !== undefined && "name" in mine ? String(mine.name) : "";
	const myself = { person: mine !== undefined && "person" in mine ? String(mine.person) : "", name: me };
	const notes = useNotes(office, view.kind === "notes");

	const place = view.kind === "channel" ? (current?.id ?? "") : view.kind === "dm" ? `dm:${view.member}` : view.kind;
	const pane = usePane(place, narrow);
	const hasPane = current !== undefined || (view.kind === "dm" && agent !== undefined) || view.kind === "notes";
	const tabs: readonly Tab[] =
		view.kind === "notes"
			? ["files"]
			: view.kind !== "channel"
				? ["details", "tools", "files"]
				: thread === undefined
					? ["details", "tools", "files", "work"]
					: ["details", "tools", "files", "work", "thread"];
	const tab = tabs.includes(pane.tab) ? pane.tab : tabs[0]!;
	const paneOpen = hasPane && pane.open;
	const toggle = () => pane.set({ open: !pane.open });
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== KEYS.pane[0] || !(event.ctrlKey || event.metaKey) || !hasPane) return;
			event.preventDefault();
			pane.set({ open: !pane.open });
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	});

	const openItem = (channel: WorkspaceId | "", opened: Thread, origin: string) => {
		if (channel === "") {
			const member = office.agents.find((each) => each.handle === opened.handle);
			if (member !== undefined) message(member.id);
			return;
		}
		pane.setAt(channel, { open: true, tab: "thread" });
		open({ kind: "channel", channel });
		setThread(opened);
		setFocus(origin);
		goTo(channel);
	};
	const showThread = (opened: Thread) => {
		setThread(opened);
		pane.set({ open: true, tab: "thread" });
	};
	const running = runningIn(work);
	const unread = unreadCount(desk.items);
	const taken = channels.some((each) => each.name === "inbox");

	const models = useSessionModels(pi, "new");
	const noModel = models.kind === "ready" && firstOffered(models.rows) === null;
	// Connecting for the first time is not being offline.
	const connection = useRegistry(PageConnection);
	const connected = useRef(false);
	if (connection === "connected") connected.current = true;
	const offline = connection === "waiting" || (connection === "connecting" && connected.current);
	const [density, setDensity] = useState<Density>(() =>
		localStorage.getItem(DENSITY) === "compact" ? "compact" : "comfortable",
	);
	const connectHref = links.href({ kind: "workspace", workspace: pi }, { kind: "settings" });
	// Roam's own page of the reader is where a name is changed.
	const rename =
		me === "Root" ? () => links.open({ kind: "person", workspace: pi, person: myself.person as never }) : undefined;
	const addStarter: AddStarter | undefined =
		mayMake(held.data.makes, MemberKind) && held.can.make !== undefined
			? (member, done) =>
					making.run(async (ctx) => {
						const make = held.can.make as never as {
							makeThing: (args: object, ctx: unknown) => Promise<unknown>;
						};
						await make.makeThing({ kind: MemberKind.name, name: member.handle, input: member }, ctx);
						done();
					})
			: undefined;
	const make = mayMake(held.data.makes, ChannelKind) ? held.can.make : undefined;
	// Getting started: every step is read from what is there.
	const rosters = useChannelsOf(channels);
	const [dismissed, setDismissed] = useState(() => localStorage.getItem(STARTED) !== null);
	const dismiss = (gone: boolean) => {
		if (gone) localStorage.setItem(STARTED, "1");
		else localStorage.removeItem(STARTED);
		setDismissed(gone);
	};
	const spoken = channels.some((channel) => (latest[channel.id] ?? 0) > 0);
	const focusComposer = () =>
		requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-slack-composer]")?.focus());
	const writeIn = (channel: (typeof channels)[number]) => {
		openChannel(channel);
		setTimeout(focusComposer, 200);
	};
	const membersOf = (channel: (typeof channels)[number]) => {
		pane.setAt(channel.id, { open: true, tab: "details" });
		openChannel(channel);
	};
	const [naming, setNaming] = useState(false);
	const first = channels[0];
	const showStart = () => (first === undefined ? open({ kind: "channel", channel: undefined }) : openChannel(first));
	const steps: readonly Step[] = [
		{
			id: "model",
			label: t("stepModel"),
			done: models.kind === "ready" && !noModel,
			verb: t("verbConnect"),
			button: t("connect"),
			go: () => links.open({ kind: "workspace", workspace: pi }, { kind: "settings" }),
		},
		{
			id: "channel",
			label: t("stepChannel"),
			done: channels.length > 0,
			verb: t("verbCreate"),
			button: t("addChannel"),
			go:
				make === undefined
					? undefined
					: () => {
							setNaming(true);
							if (narrow) setListOpen(true);
						},
		},
		{
			id: "agents",
			label: t("stepAgents"),
			done: rosters.staffed,
			verb: t("verbAdd"),
			button: t("addMembers"),
			go:
				office.agents.length === 0
					? () => open({ kind: "agents" })
					: first === undefined
						? undefined
						: () => membersOf(current ?? first),
		},
		{
			id: "message",
			label: t("stepMessage"),
			done: spoken,
			verb: t("verbWrite"),
			button: t("writeMessage"),
			go: first === undefined ? undefined : () => writeIn(current ?? first),
		},
	];
	const starting = !dismissed && view.kind === "channel" && rosters.read && steps.some((step) => !step.done);
	const members =
		current === undefined ? undefined : office.agents.filter((each) => rosters.of(each.id).includes(current));
	const lacking: readonly Step[] =
		current === undefined || members === undefined
			? []
			: [
					{
						id: "members",
						label: t("emptyMembers"),
						done: members.length > 0,
						verb: t("verbAdd"),
						button: t("addMembers"),
						go: () => (office.agents.length === 0 ? open({ kind: "agents" }) : membersOf(current)),
					},
					{
						id: "admin",
						label: t("emptyAdmin"),
						done: rosters.adminOf(current.id) !== null,
						verb: t("verbChoose"),
						button: t("chooseAdmin"),
						go: members.length === 0 ? undefined : () => membersOf(current),
					},
					{
						id: "message",
						label: t("emptyMessage"),
						done: false,
						verb: t("verbWrite"),
						button: t("writeMessage"),
						go: focusComposer,
					},
				];
	const session = view.kind === "dm" ? dms.find((each) => each.member === view.member)?.session : undefined;
	const title =
		view.kind === "channel"
			? current === undefined
				? t("app")
				: `#${current.name}`
			: view.kind === "dm" || view.kind === "profile"
				? `@${agent?.handle ?? ""}`
				: view.kind === "notes"
					? t("notesTitle")
					: view.kind === "environments"
						? t("environments")
						: view.kind === "agents"
							? t("agents")
							: view.kind === "tools"
								? t("tools")
								: view.kind === "inbox"
									? "#inbox"
									: view.kind === "help"
										? t("help")
										: t("searchLabel");
	const showList = !narrow || listOpen;
	const showMain = !narrow || (!listOpen && !paneOpen);
	const field = (
		<SearchField
			environments={environments.list.map((each) => each.name)}
			channels={channels}
			handles={office.agents.map((each) => each.handle)}
			me={me}
			onSearch={(query) => open({ kind: "search", query })}
			showing={view.kind === "search"}
		/>
	);
	const searchButton = narrow ? (
		<IconButton
			aria-expanded={searching}
			aria-label={t("searchLabel")}
			data-slack-search-open=""
			onClick={() => setSearching(!searching)}
		>
			<svg
				aria-hidden="true"
				fill="none"
				height="16"
				stroke="currentColor"
				strokeWidth="1.5"
				viewBox="0 0 16 16"
				width="16"
			>
				<circle cx="7" cy="7" r="4.5" />
				<path d="m10.5 10.5 3.5 3.5" />
			</svg>
		</IconButton>
	) : null;
	return (
		<Tones.Provider value={tones}>
			<Environments.Provider value={environments}>
				<div
					className={styles.app}
					data-density={density}
					data-pane={paneOpen ? "open" : "closed"}
					data-slack={narrow ? "phone" : "desktop"}
				>
					{channels.map((channel) => (
						<LatestFor channel={channel.id} key={channel.id} onLatest={onLatest} />
					))}
					{rosters.probes}
					{current === undefined ? null : <WorkOf channel={current.id} key={current.id} onRows={setWork} />}
					{narrow ? (
						searching ? (
							<div className={styles.top}>{field}</div>
						) : null
					) : (
						<TitleBarItem id="isagi.slack.search">
							<div className={styles.titleSearch}>{field}</div>
						</TitleBarItem>
					)}
					{showList ? (
						<nav className={styles.left}>
							<div className={styles.listHead}>
								<h2 className={styles.heading}>{t("channels")}</h2>
								{searchButton}
							</div>
							<NavRow
								badge={unread}
								current={view.kind === "inbox"}
								label="#inbox"
								note={taken ? t("builtIn") : undefined}
								onClick={() => open({ kind: "inbox" })}
								unread={unread > 0}
							/>
							{channels.length === 0 ? <p className={styles.empty}>{t("noChannels")}</p> : null}
							{channels.map((channel) => {
								const unread = channel.id !== current?.id && (latest[channel.id] ?? 0) > channel.seen;
								return (
									<NavRow
										current={channel.id === current?.id}
										key={channel.id}
										label={`#${channel.name}`}
										onClick={() => openChannel(channel)}
										unread={unread}
									/>
								);
							})}
							{make === undefined ? null : (
								<AddChannel
									held={held}
									key={naming ? "named" : "unnamed"}
									onMade={(id) => {
										setNaming(false);
										open({ kind: "channel", channel: id });
									}}
									start={naming}
								/>
							)}
							<h2 className={styles.heading}>{t("directMessages")}</h2>
							<NavRow
								current={view.kind === "notes"}
								icon={<Initial name={me} />}
								label={t("you", me)}
								onClick={() => open({ kind: "notes" })}
							/>
							{office.agents
								.filter((each) => dms.some((dm) => dm.member === each.id))
								.map((each) => {
									const dm = dms.find((one) => one.member === each.id);
									const row = rows.find((one) => dm !== undefined && one.workspace.endsWith(dm.session));
									const active = view.kind === "dm" && view.member === each.id;
									return (
										<NavRow
											current={active}
											icon={<Avatar handle={each.handle} />}
											key={each.id}
											label={each.handle}
											onClick={() => open({ kind: "dm", member: each.id })}
											unread={
												!active && row?.presence.kind === "present" && markOf(row.presence) === "unread"
											}
										/>
									);
								})}
							<div className={styles.divider} />
							<NavRow
								current={view.kind === "agents" || view.kind === "profile"}
								icon={<GroupIcon />}
								label={t("agents")}
								onClick={() => open({ kind: "agents" })}
							/>
							<NavRow
								current={view.kind === "tools"}
								icon={<InfoIcon />}
								label={t("tools")}
								onClick={() => open({ kind: "tools" })}
							/>
							{environments.installed ? (
								<NavRow
									current={view.kind === "environments"}
									icon={<BuildIcon />}
									label={t("environments")}
									onClick={() => open({ kind: "environments" })}
								/>
							) : null}
							<NavRow
								current={view.kind === "help"}
								icon={<span aria-hidden="true">?</span>}
								label={t("help")}
								onClick={() => open({ kind: "help" })}
							/>
						</nav>
					) : null}
					{showMain && !(narrow && listOpen) ? (
						<main className={styles.chat}>
							<header className={styles.header}>
								{narrow ? (
									<IconButton aria-label={t("back")} onClick={() => setListOpen(true)}>
										<ArrowBackIcon />
									</IconButton>
								) : null}
								<h1 className={styles.title}>{title}</h1>
								<span className={styles.running}>
									{current !== undefined && running > 0 ? (
										<button
											className={styles.link}
											data-slack-running=""
											onClick={() => pane.set({ open: true, tab: "work" })}
											type="button"
										>
											{t("running", running)}
										</button>
									) : null}
								</span>
								{view.kind === "dm" && session !== undefined && agent !== undefined ? (
									<DataActions
										id={session}
										kind="dm"
										name={`@${agent.handle}`}
										office={office}
										onRemoved={() => open({ kind: "agents" })}
									/>
								) : view.kind === "notes" ? (
									<DataActions id="" kind="notes" name={title} office={office} />
								) : view.kind === "profile" && agent !== undefined ? (
									<DataActions
										id={agent.id}
										kind="agent"
										name={`@${agent.handle}`}
										office={office}
										onRemoved={() => open({ kind: "agents" })}
									/>
								) : null}
								{searchButton}
								{hasPane ? (
									<IconButton
										aria-label={t("togglePane")}
										aria-pressed={pane.open}
										onClick={toggle}
										title={t("togglePane")}
									>
										<PaneIcon />
									</IconButton>
								) : null}
							</header>
							<ErrorLine text={action.error ?? making.error} />
							{offline ? (
								<output className={styles.banner} data-slack-banner="offline">
									{t("offline")}
								</output>
							) : noModel && !starting ? (
								<output className={styles.banner} data-slack-banner="model">
									<span>{t("noModel")}</span>
									<a href={connectHref}>{t("connect")}</a>
								</output>
							) : null}
							{starting ? (
								<div className={styles.startRoom}>
									<Steps onDismiss={() => dismiss(true)} steps={steps} title={t("startTitle")} />
								</div>
							) : null}
							{view.kind === "dm" && session !== undefined && agent !== undefined ? (
								<div className={styles.dmEnv}>
									<ThreadEnvironment admin={null} channel={null} member={agent.id} session={session} />
								</div>
							) : null}
							{view.kind === "channel" && current !== undefined ? (
								<ChannelChat
									channel={current}
									key={current.id}
									empty={
										starting ? undefined : (
											<Steps
												steps={lacking.filter((step) => !step.done)}
												title={t("emptyTitle", current.name)}
											/>
										)
									}
									focus={focus}
									me={myself}
									noModel={noModel}
									save={
										office.held?.can.keep === undefined
											? undefined
											: (text) =>
													new Promise((resolve, reject) =>
														saving.overlap(async (ctx) => {
															try {
																await office.held?.can.keep?.addNote(
																	{ text, request: `${Date.now()}` },
																	ctx,
																);
																resolve(null);
															} catch (error) {
																reject(error);
															}
														}),
													)
									}
									office={office}
									onThread={showThread}
									pi={pi}
								/>
							) : view.kind === "dm" ? (
								session === undefined ? (
									<Text className={styles.pad}>{t("loading")}</Text>
								) : (
									<Conversation
										key={session}
										reveal={reveal?.member === view.member ? reveal.entry : undefined}
										session={session}
									/>
								)
							) : view.kind === "inbox" ? (
								<InboxView channels={channels} desk={desk} onOpen={openItem} />
							) : view.kind === "notes" ? (
								<NotesView name={me} notes={notes} />
							) : view.kind === "agents" ? (
								<Registry
									channels={channels}
									onAdd={addStarter}
									office={office}
									onOpen={(member) => open({ kind: "profile", member })}
									pi={pi}
								/>
							) : view.kind === "profile" && agent !== undefined ? (
								<Profile
									agent={agent}
									channels={channels}
									office={office}
									onChannel={openChannel}
									onMessage={use === undefined ? undefined : () => message(agent.id)}
									pi={pi}
								/>
							) : view.kind === "help" ? (
								<HelpPage
									density={density}
									onDensity={(next) => {
										localStorage.setItem(DENSITY, next);
										setDensity(next);
									}}
									onName={rename}
									onStart={() => {
										dismiss(false);
										showStart();
									}}
								/>
							) : view.kind === "environments" ? (
								<EnvironmentsPage
									channels={channels}
									office={office}
									onAdd={
										mayMake(held.data.makes, { name: ENVIRONMENT } as never) && held.can.make !== undefined
											? (name, done) =>
													making.run(async (ctx) => {
														const made = await (
															held.can.make as never as {
																makeThing: (args: object, ctx: unknown) => Promise<{ thing: string }>;
															}
														).makeThing({ kind: ENVIRONMENT, name, input: { name } }, ctx);
														done(made.thing);
													})
											: undefined
									}
									pi={pi}
								/>
							) : view.kind === "tools" ? (
								<ToolsPage channels={channels} office={office} pi={pi} />
							) : view.kind === "search" && INBOX.test(view.query) ? (
								<InboxSearch
									channels={channels}
									desk={desk}
									onOpen={openItem}
									query={view.query.replace(INBOX, " ")}
								/>
							) : view.kind === "search" ? (
								<Results
									channels={channels}
									key={view.query}
									office={office}
									onOpen={(id, found) => {
										if (id.startsWith("dm:")) {
											// A direct message's result carries its entry in the last part of its id.
											setReveal({ member: id.slice(3), entry: Number.parseInt(found.slice(-12), 16) });
											message(id.slice(3));
										} else open(id === "" ? { kind: "notes" } : { kind: "channel", channel: id });
									}}
									query={view.query}
								/>
							) : null}
						</main>
					) : null}
					{paneOpen && !(narrow && listOpen) ? (
						<Pane
							narrow={narrow}
							onClose={() => pane.set({ open: false })}
							onTab={(next) => pane.set({ tab: next })}
							tab={tab}
							tabs={tabs}
						>
							{current !== undefined ? (
								<ChannelPane
									channel={current}
									channels={channels}
									key={current.id}
									office={office}
									onMessage={use === undefined ? undefined : message}
									stamp={String(latest[current.id] ?? "")}
									onAgent={(member) => open({ kind: "profile", member })}
									pi={pi}
									onThread={showThread}
									tab={tab}
									thread={thread}
									work={work}
								/>
							) : view.kind === "notes" ? (
								<NotesPane notes={notes.page?.notes ?? []} />
							) : agent !== undefined ? (
								<AgentPane
									agent={agent}
									channels={channels}
									office={office}
									onAgent={(member) => open({ kind: "profile", member })}
									pi={pi}
									tab={tab}
								/>
							) : null}
						</Pane>
					) : null}
				</div>
			</Environments.Provider>
		</Tones.Provider>
	);
}

const STARTED = "isagi.slack.started";
const DENSITY = "isagi.slack.density";
const INBOX = /(?:^|\s)in:#?inbox(?=\s|$)/i;

/** Reports a channel's runs up, when something of them changes. */
function WorkOf({
	channel,
	onRows,
}: {
	readonly channel: WorkspaceId;
	readonly onRows: (rows: readonly Row[]) => void;
}) {
	const rows = useWork(channel);
	const last = useRef("");
	useEffect(() => {
		const key = JSON.stringify(rows);
		if (key === last.current) return;
		last.current = key;
		onRows(rows);
	});
	useEffect(() => () => onRows([]), [onRows]);
	return null;
}

function LatestFor({
	channel,
	onLatest,
}: {
	readonly channel: WorkspaceId;
	readonly onLatest: (id: string, at: number) => void;
}) {
	const report = useCallback((at: number) => onLatest(channel, at), [channel, onLatest]);
	return <Latest channel={channel} onLatest={report} />;
}

/** A side pane's sign: a frame with its right column. */
function PaneIcon() {
	return (
		<svg
			aria-hidden="true"
			fill="none"
			height="16"
			stroke="currentColor"
			strokeWidth="1.5"
			viewBox="0 0 16 16"
			width="16"
		>
			<rect height="11" rx="1.5" width="13" x="1.5" y="2.5" />
			<path d="M10 2.5v11" />
		</svg>
	);
}

function NavRow({
	label,
	current,
	unread,
	icon,
	onClick,
	badge,
	note,
}: {
	/** What needs the reader, shown as a number. */
	readonly badge?: number;
	readonly note?: string | undefined;
	readonly label: string;
	readonly current: boolean;
	readonly unread?: boolean;
	readonly icon?: React.ReactNode;
	readonly onClick: () => void;
}) {
	const { t } = useMessages(messages);
	return (
		<button
			aria-current={current ? "page" : undefined}
			className={styles.row}
			data-slack-nav={label}
			data-unread={unread === true ? "" : undefined}
			onClick={onClick}
			type="button"
		>
			{icon}
			<span className={styles.grow}>{label}</span>
			{note === undefined ? null : <span className={styles.badge}>{note}</span>}
			{badge !== undefined && badge > 0 ? (
				<span aria-label={t("needYou", badge)} className={styles.needs} data-slack-badge="" role="img">
					{badge}
				</span>
			) : unread === true && badge === undefined ? (
				<span aria-label={t("unread")} className={styles.dot} role="img" />
			) : null}
		</button>
	);
}

function ChannelChat({
	channel,
	office,
	pi,
	noModel,
	onThread,
	focus,
	me,
	save,
	empty,
}: {
	readonly me: { readonly person: string; readonly name: string };
	readonly save: ((text: string) => Promise<unknown>) | undefined;
	readonly empty: React.ReactNode;
	readonly focus?: string | undefined;
	readonly channel: Channel;
	readonly office: Office;
	readonly pi: WorkspaceId;
	readonly noModel: boolean;
	readonly onThread: (thread: Thread) => void;
}) {
	const { t } = useMessages(messages);
	const logs = useThings(channel.id, { kind: LogKind });
	const log = logs.kind === "ready" ? logs.rows.find((row) => row.from === null) : undefined;
	const { roster } = useRoster(channel.id);
	const activity = useActivity(channel.id);
	const members = office.agents.filter((agent) => roster?.members.includes(agent.id));
	if (log === undefined) return <Text className={styles.pad}>{t("loading")}</Text>;
	return (
		<Messages
			activity={activity}
			channel={channel.name}
			empty={empty}
			focus={focus}
			me={me}
			save={save}
			log={idOf(LogKind, log)!}
			noModel={noModel}
			onThread={onThread}
			pi={pi}
			seen={channel.seen}
			tagging={{
				members,
				known: office.agents.map((agent) => agent.handle),
				admin: members.find((agent) => agent.id === roster?.admin)?.handle,
			}}
			workspace={channel.id}
		/>
	);
}

function AddChannel({
	held,
	onMade,
	start,
}: {
	readonly held: PiHeld;
	readonly onMade: (id: WorkspaceId) => void;
	/** Opens with the name field, for a press elsewhere. */
	readonly start: boolean;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const action = useAction(held);
	const [name, setName] = useState<string | undefined>(start ? "" : undefined);
	const make = held.can.make;
	if (make === undefined) return null;
	if (name === undefined) {
		return (
			<button className={styles.row} data-slack-add-channel="" onClick={() => setName("")} type="button">
				<AddIcon />
				<span className={styles.grow}>{t("addChannel")}</span>
			</button>
		);
	}
	return (
		<form
			className={styles.inline}
			onSubmit={(event) => {
				event.preventDefault();
				const wanted = name.trim().replace(/^#/, "");
				if (wanted === "") return;
				action.run(async (ctx) => {
					const made = await make.makeWorkspace({ kind: ChannelKind.name, name: wanted, input: {} }, ctx);
					setName(undefined);
					onMade(made.workspace);
					links.open({ kind: "workspace", workspace: made.workspace });
				});
			}}
		>
			<Input
				aria-label={t("channelName")}
				autoFocus
				onValueChange={setName}
				placeholder={t("channelName")}
				value={name}
			/>
			<div className={styles.formEnd}>
				<Button hierarchy="tertiary" onClick={() => setName(undefined)}>
					{t("cancel")}
				</Button>
				<Button pending={action.pending} type="submit">
					{t("create")}
				</Button>
			</div>
			<ErrorLine text={action.error} />
		</form>
	);
}
