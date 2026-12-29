// The plugin's rows: messages, agents, channel rosters, grants, the sessions it opened and people's notes.
import {
	and,
	arr,
	bool,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	gt,
	int,
	invalid,
	json,
	lit,
	lt,
	method,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
	str,
	union,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import {
	AgentRow,
	Author,
	Grant,
	LogId,
	Member,
	MemberFields,
	MemberId,
	Message,
	Note,
	PAGE,
	Roster,
	Rules,
	Thread,
	ThreadSummary,
} from "./contract.ts";
import { Approval, Doing, Item, Run } from "./contract-live.ts";
import { laterThanThis, slackPlugin, VERSION } from "./plugin.ts";

/** A session the plugin opened: a channel thread (`channel`) or a direct message (`""`). */
export const Opened = obj({
	session: str(),
	channel: str(),
	member: str(),
	handle: str(),
	person: str(),
	/** The message a thread answers. */
	origin: str(),
	admin: bool(),
	delegated: bool(),
	instructions: str(),
	/** The things the plugin hid there. */
	hidden: arr(str()),
	/** When the newest answer posted to the channel was written. */
	posted: int(),
});
export type Opened = Static<typeof Opened>;

/** A channel's log and roster. */
export const ChannelRow = obj({ channel: str(), log: str(), roster: Roster });
export type ChannelRow = Static<typeof ChannelRow>;

/** An attached file; `message` is empty until sent, `mime` until its bytes landed. */
export const FileRow = obj({
	scope: str(),
	id: str(),
	person: str(),
	message: str(),
	name: str(),
	size: int(),
	mime: str(),
	at: EpochMs,
});
export type FileRow = Static<typeof FileRow>;

/** What a thread held when it was last counted: up to which entry, written when, and who took part. */
export const Counted = obj({
	entry: int(),
	stamp: int(),
	count: int(),
	first: int(),
	last: int(),
	people: arr(obj({ kind: str(), name: str() })),
	persons: arr(str()),
});
export type Counted = Static<typeof Counted>;

/** One send as the sender numbered it, so a repeat answers with what the first one made. */
const Sent = obj({ id: str(), digest: str() });
/** `repeat`: the request was already stored; `conflict`: its number was used for other content. */
const Outcome = union([lit("new"), lit("repeat"), lit("conflict"), lit("unready")]);

/** A thread to be started: written with the message that asked for it, gone once its agent has been told. */
export const Start = obj({
	key: str(),
	log: str(),
	message: str(),
	channel: str(),
	member: str(),
	handle: str(),
	person: str(),
	/** Who asked: the person's name, or the delegating agent's handle. */
	by: str(),
	/** What the thread was asked, and what its agent is told. */
	task: str(),
	told: str(),
	/** The delegating session, or `""`. */
	parent: str(),
	environment: str(),
	environmentChannel: str(),
	at: int(),
});
export type Start = Static<typeof Start>;

/** The environment of a thread (by session) or of a sent message (by message): an id and the channel's name. */
export const Pin = obj({ key: str(), environment: str(), channel: str() });
export type Pin = Static<typeof Pin>;
/** The plugin's rows, their named queries and every write. */
export const SlackStore = slackPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		pins: queries(Pin, { all: obj({}) }),
		pin: method(obj({ key: str() }), union([Pin, nul()])),
		/** `environment: ""` takes the pin away. */
		setPin: method(Pin),
		/** A log's messages, newest first. */
		messages: queries(Message, { newest: obj({ log: LogId }) }),
		/** A log's thread summaries. */
		summaries: queries(ThreadSummary, { of: obj({ log: LogId }) }),
		approvals: queries(Approval, { of: obj({ session: str() }) }),
		/** What a session's run is doing now: one row at most, gone when the call or the run ends. */
		doings: queries(Doing, { of: obj({ session: str() }) }),
		setDoing: method(obj({ session: str(), doing: union([Doing, nul()]) })),
		/** A call a person denied in this run: the same one is refused without asking again. */
		isDenied: method(obj({ session: str(), digest: str() }), bool()),
		setDenied: method(obj({ session: str(), digest: str() })),
		clearDenied: method(obj({ session: str() })),
		putApproval: method(Approval),
		runs: queries(Run, { of: obj({ session: str() }) }),
		putRun: method(Run),
		allRuns: method(obj({ session: str() }), arr(Run)),
		allApprovals: method(obj({ session: str() }), arr(Approval)),
		allItems: method(obj({ person: str() }), arr(Item)),
		inbox: queries(Item, { of: obj({ person: str() }) }),
		putItem: method(obj({ person: str(), item: Item })),
		tones: queries(obj({ member: str(), tone: int() }), { all: obj({}) }),
		allTones: method(obj({}), arr(obj({ member: str(), tone: int() }))),
		putTone: method(obj({ member: str(), tone: int() })),
		putSummary: method(obj({ log: LogId, summary: ThreadSummary })),
		/** Writes a message as given; ids and times the server assigns go through `append`. */
		add: method(obj({ log: LogId, message: Message })),
		/** Appends after every message of the log, once per request, binding its files in the same step. */
		append: method(
			obj({
				log: LogId,
				author: Author,
				text: str(),
				person: str(),
				request: opt(Sent),
				scope: str(),
				files: arr(str()),
				/** Written with a new message; each gets its key and the message's id. */
				starts: opt(arr(Start)),
			}),
			obj({ outcome: Outcome, message: union([Message, nul()]) }),
		),
		addNote: method(
			obj({ person: str(), text: str(), request: opt(Sent), scope: str(), files: arr(str()) }),
			obj({ outcome: Outcome, note: union([Note, nul()]) }),
		),
		/** How many messages lie between two of a log, up to 1,000. */
		between: method(obj({ log: LogId, after: str(), before: str() }), int()),
		request: method(obj({ scope: str(), person: str(), request: str() }), union([Sent, nul()])),
		putRequest: method(obj({ scope: str(), person: str(), request: str(), sent: Sent })),
		counted: method(obj({ session: str() }), union([Counted, nul()])),
		putCounted: method(obj({ session: str(), counted: Counted })),
		addThread: method(obj({ log: LogId, id: str(), thread: Thread })),
		older: method(obj({ log: LogId, before: str() }), obj({ messages: arr(Message), more: bool() })),
		agents: queries(AgentRow, { all: obj({}) }),
		member: queries(Member, { one: obj({ member: MemberId }) }),
		allAgents: method(obj({}), arr(AgentRow)),
		setMember: method(obj({ member: MemberId, value: Member })),
		channel: queries(ChannelRow, { one: obj({ channel: str() }) }),
		channels: method(obj({}), arr(ChannelRow)),
		setChannel: method(ChannelRow),
		grants: queries(Grant, { all: obj({}) }),
		allGrants: method(obj({}), arr(Grant)),
		setGrant: method(obj({ thing: str(), rules: union([Rules, nul()]) })),
		opened: method(obj({ session: str() }), union([Opened, nul()])),
		/** Sessions older than `before`, newest first. */
		openedPage: method(obj({ before: str() }), obj({ rows: arr(Opened), more: bool() })),
		channelOf: method(obj({ channel: str() }), union([ChannelRow, nul()])),
		agent: method(obj({ member: MemberId }), union([AgentRow, nul()])),
		item: method(obj({ person: str(), key: str() }), union([Item, nul()])),
		allOpened: method(obj({}), arr(Opened)),
		allPins: method(obj({}), arr(Pin)),
		putOpened: method(Opened),
		/** Changes a thread's record, never bringing back one that was removed since it was read. */
		updateOpened: method(Opened),
		/** `putOpened` with, in the same step, the key of the start it answers. */
		putStarted: method(obj({ key: str(), opened: Opened })),
		/** The session opened for a start; `""`: none. */
		startedAs: method(obj({ key: str() }), str()),
		putStart: method(Start),
		dropStart: method(obj({ key: str() })),
		allStarts: method(obj({}), arr(Start)),
		allFiles: method(obj({}), arr(FileRow)),
		/** The newest version whose tool defaults every open session was brought up to; `""`: none. */
		reached: method(obj({}), str()),
		setReached: method(obj({ version: str() })),
		notes: method(obj({ person: str(), before: str() }), obj({ notes: arr(Note), more: bool() })),
		putNote: method(obj({ person: str(), note: Note })),
		/** Whether the person had that note; another's is never touched. */
		editNote: method(obj({ person: str(), id: str(), text: str() }), bool()),
		deleteNote: method(obj({ person: str(), id: str() }), bool()),
		file: method(obj({ scope: str(), id: str() }), union([FileRow, nul()])),
		filesOf: method(obj({ scope: str() }), arr(FileRow)),
		putFile: method(FileRow),
		dropFile: method(obj({ scope: str(), id: str() })),
		clear: method(obj({ log: LogId })),
		clearChannel: method(obj({ channel: str() })),
		clearMember: method(obj({ member: MemberId })),
		/** The rows of sessions, a channel or a member that are gone. */
		forget: method(obj({ sessions: arr(str()), channel: str(), member: str() })),
	},
});

const Messages = slackPlugin.table("messages", {
	version: 1,
	columns: {
		log: LogId,
		id: str(),
		at: EpochMs,
		author: json(Author, { version: 1 }),
		text: str(),
		threads: json(arr(Thread), { version: 1 }),
	},
	key: ["log", "id"],
});
const Summaries = slackPlugin.table("summaries", {
	version: 1,
	columns: { log: LogId, session: str(), summary: json(ThreadSummary, { version: 1 }) },
	key: ["log", "session"],
});
const Approvals = slackPlugin.table("approvals", {
	version: 1,
	columns: { session: str(), request: str(), approval: json(Approval, { version: 1 }) },
	key: ["session", "request"],
});
const Doings = slackPlugin.table("doing", {
	version: 1,
	columns: { session: str(), doing: json(Doing, { version: 1 }) },
	key: ["session"],
});
const Denials = slackPlugin.table("denials", {
	version: 1,
	columns: { session: str(), digest: str() },
	key: ["session", "digest"],
});
const Runs = slackPlugin.table("runs", {
	version: 1,
	columns: { session: str(), run: json(Run, { version: 1 }) },
	key: ["session"],
});
const Inbox = slackPlugin.table("inbox", {
	version: 1,
	columns: { person: str(), key: str(), item: json(Item, { version: 1 }) },
	key: ["person", "key"],
});
const Tones = slackPlugin.table("tones", { version: 1, columns: { member: str(), tone: int() }, key: ["member"] });
const Members = slackPlugin.table("members", {
	version: 1,
	columns: {
		member: MemberId,
		handle: str(),
		role: str(),
		instructions: str(),
		skills: json(MemberFields.skills, { version: 1 }),
		files: json(MemberFields.files, { version: 1 }),
	},
	key: ["member"],
});
const Channels = slackPlugin.table("channels", {
	version: 1,
	columns: { channel: str(), log: str(), roster: json(Roster, { version: 1 }) },
	key: ["channel"],
});
const Grants = slackPlugin.table("grants", {
	version: 1,
	columns: { thing: str(), rules: json(Rules, { version: 1 }) },
	key: ["thing"],
});
const Sessions = slackPlugin.table("sessions", {
	version: 1,
	columns: { session: str(), opened: json(Opened, { version: 1 }) },
	key: ["session"],
});
const Reached = slackPlugin.table("reached", {
	version: 1,
	columns: { key: str(), version: str() },
	key: ["key"],
});
const Starts = slackPlugin.table("starts", {
	version: 1,
	columns: { key: str(), start: json(Start, { version: 1 }) },
	key: ["key"],
});
const Started = slackPlugin.table("started", {
	version: 1,
	columns: { key: str(), session: str() },
	key: ["key"],
});
const Notes = slackPlugin.table("notes", {
	version: 1,
	columns: { person: str(), id: str(), at: EpochMs, text: str(), edited: int() },
	key: ["person", "id"],
});

const Files = slackPlugin.table("files", {
	version: 1,
	columns: {
		scope: str(),
		id: str(),
		person: str(),
		message: str(),
		name: str(),
		size: int(),
		mime: str(),
		at: EpochMs,
	},
	key: ["scope", "id"],
});

const Requests = slackPlugin.table("requests", {
	version: 1,
	columns: { scope: str(), person: str(), request: str(), sent: json(Sent, { version: 1 }) },
	key: ["scope", "person", "request"],
});
const Pins = slackPlugin.table("pins", {
	version: 1,
	columns: { key: str(), environment: str(), channel: str() },
	key: ["key"],
});
const Counts = slackPlugin.table("counts", {
	version: 1,
	columns: { session: str(), counted: json(Counted, { version: 1 }) },
	key: ["session"],
});

/** `fresh`, or the id right after `last` when the clock went back and `fresh` would sort before it. */
export function following(last: string | undefined, fresh: string): string {
	if (last === undefined || fresh > last) return fresh;
	const next = (BigInt(`0x${last.replaceAll("-", "")}`) + 1n).toString(16).padStart(32, "0");
	return `${next.slice(0, 8)}-${next.slice(8, 12)}-${next.slice(12, 16)}-${next.slice(16, 20)}-${next.slice(20)}`;
}

/** The rows one page of a whole read takes; a whole read goes on until none is left. */
const PAGE_ROWS = 500;

/** A row as a message. */
const asMessage = ({ id, at, author, text, threads }: Message): Message => ({
	id,
	at,
	author,
	text,
	threads,
});

const asAgent = ({ member, handle, role, instructions, skills, files }: Member & { member: MemberId }): AgentRow => ({
	id: member,
	handle,
	role,
	instructions,
	skills,
	files,
});

/** Every row `page` reads, a page at a time: nothing is left out. */
async function every<R>(
	page: (limit: number, options?: { after: string }) => Promise<{ readonly items: R[]; readonly next?: string }>,
): Promise<R[]> {
	const rows: R[] = [];
	let after: string | undefined;
	do {
		const read = await page(PAGE_ROWS, after === undefined ? undefined : { after });
		rows.push(...read.items);
		after = read.next;
	} while (after !== undefined);
	return rows;
}

/** Serves `SlackStore` on `host`. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(SlackStore, (_params, self) => {
		const messages = self.table(Messages);
		const summaries = self.table(Summaries);
		const members = self.table(Members);
		const channels = self.table(Channels);
		const grants = self.table(Grants);
		const sessions = self.table(Sessions);
		const notes = self.table(Notes);
		const approvals = self.table(Approvals);
		const runs = self.table(Runs);
		const doings = self.table(Doings);
		const denials = self.table(Denials);
		const inbox = self.table(Inbox);
		const tones = self.table(Tones);
		const files = self.table(Files);
		const requests = self.table(Requests);
		const counts = self.table(Counts);
		const pins = self.table(Pins);
		const reachedRows = self.table(Reached);
		const starts = self.table(Starts);
		const started = self.table(Started);
		type Tx = Parameters<Parameters<typeof self.tx>[0]>[0];
		/** `self.tx`, refused when a later release wrote this data: its rows may mean what this one can't tell. */
		const guarded = <T>(run: (tx: Tx) => Promise<T>, ctx: Parameters<typeof self.tx>[1]) =>
			self.tx(async (tx) => {
				const by = (await tx.get(reachedRows, { key: "sessions" }))?.version ?? "";
				if (laterThanThis(by))
					throw invalid(
						"args",
						`slack: this data was written by release ${by}, later than this one (${VERSION}). Update to read it.`,
					);
				return run(tx);
			}, ctx) as Promise<T>;
		/** Whether every one of `ids` is a landed, unsent file of the person's. */
		const ready = async (tx: Tx, scope: string, person: string, ids: readonly string[]) => {
			for (const id of new Set(ids)) {
				const row = await tx.get(files, { scope, id });
				if (row === undefined || row.person !== person || row.message !== "" || row.mime === "") return false;
			}
			return true;
		};
		const bind = (tx: Tx, scope: string, ids: readonly string[], message: string) => {
			for (const id of new Set(ids)) tx.update(files, { scope, id }, { message });
		};
		const asFile = ({ scope, id, person, message, name, size, mime, at }: FileRow): FileRow => ({
			scope,
			id,
			person,
			message,
			name,
			size,
			mime,
			at,
		});
		const memberColumns = ["member", "handle", "role", "instructions", "skills", "files"] as const;
		const channelColumns = ["channel", "log", "roster"] as const;
		const asPin = ({ key, environment, channel }: Pin): Pin => ({ key, environment, channel });
		return {
			// Keys are ids minted in order: the newest pins.
			pins: self.queries(
				pins,
				{ map: asPin, reads: ["key", "environment", "channel"] },
				{ all: (_args: Record<never, never>) => query(Pins).orderBy((row) => row.key, "desc") },
			),
			pin: ({ key }, ctx) =>
				guarded(async (tx) => {
					const row = await tx.get(pins, { key });
					return row === undefined ? null : asPin(row);
				}, ctx),
			setPin: (row, ctx) =>
				guarded(async (tx) => {
					if (row.environment === "") tx.delete(pins, { key: row.key });
					else tx.put(pins, row);
					return null;
				}, ctx),
			messages: self.queries(
				messages,
				{ map: asMessage, reads: ["id", "at", "author", "text", "threads"] },
				{
					newest: ({ log }: { log: LogId }) =>
						query(Messages)
							.where((row) => eq(row.log, log))
							.orderBy((row) => row.id, "desc"),
				},
			),
			summaries: self.queries(
				summaries,
				{ map: ({ summary }) => summary, reads: ["summary"] },
				{
					// Newest thread first: session ids are minted in order.
					of: ({ log }: { log: LogId }) =>
						query(Summaries)
							.where((row) => eq(row.log, log))
							.orderBy((row) => row.session, "desc"),
				},
			),
			approvals: self.queries(
				approvals,
				{ map: ({ approval }) => approval, reads: ["approval"] },
				{ of: ({ session }: { session: string }) => query(Approvals).where((row) => eq(row.session, session)) },
			),
			putApproval: (approval, ctx) =>
				guarded(async (tx) => {
					tx.put(approvals, { session: approval.session, request: approval.request, approval });
					return null;
				}, ctx),
			doings: self.queries(
				doings,
				{ map: ({ doing }) => doing, reads: ["doing"] },
				{ of: ({ session }: { session: string }) => query(Doings).where((row) => eq(row.session, session)) },
			),
			setDoing: ({ session, doing }, ctx) =>
				guarded(async (tx) => {
					if (doing === null) tx.delete(doings, { session });
					else tx.put(doings, { session, doing });
					return null;
				}, ctx),
			isDenied: (key, ctx) => guarded(async (tx) => (await tx.get(denials, key)) !== undefined, ctx),
			setDenied: (row, ctx) =>
				guarded(async (tx) => {
					tx.put(denials, row);
					return null;
				}, ctx),
			clearDenied: ({ session }, ctx) =>
				guarded(async (tx) => {
					const rows = await every((n, o) =>
						tx.page(
							denials,
							query(Denials).where((row) => eq(row.session, session)),
							n,
							o,
						),
					);
					for (const row of rows) tx.delete(denials, row);
					return null;
				}, ctx),
			runs: self.queries(
				runs,
				{ map: ({ run }) => run, reads: ["run"] },
				{ of: ({ session }: { session: string }) => query(Runs).where((row) => eq(row.session, session)) },
			),
			putRun: (run, ctx) =>
				guarded(async (tx) => {
					tx.put(runs, { session: run.session, run });
					return null;
				}, ctx),
			inbox: self.queries(
				inbox,
				{ map: ({ item }) => item, reads: ["item"] },
				{ of: ({ person }: { person: string }) => query(Inbox).where((row) => eq(row.person, person)) },
			),
			putItem: ({ person, item }, ctx) =>
				guarded(async (tx) => {
					if ((await tx.get(sessions, { session: item.session })) !== undefined)
						tx.put(inbox, { person, key: item.key, item });
					return null;
				}, ctx),
			tones: self.queries(
				tones,
				{ map: ({ member, tone }) => ({ member, tone }), reads: ["member", "tone"] },
				{ all: (_args: Record<never, never>) => query(Tones) },
			),
			allRuns: ({ session }, ctx) =>
				guarded(
					async (tx) =>
						(
							await every((n, o) =>
								tx.page(
									runs,
									query(Runs).where((row) => eq(row.session, session)),
									n,
									o,
								),
							)
						).map((row) => row.run),
					ctx,
				),
			allApprovals: ({ session }, ctx) =>
				guarded(
					async (tx) =>
						(
							await every((n, o) =>
								tx.page(
									approvals,
									query(Approvals).where((row) => eq(row.session, session)),
									n,
									o,
								),
							)
						).map((row) => row.approval),
					ctx,
				),
			allItems: ({ person }, ctx) =>
				guarded(
					async (tx) =>
						(
							await every((n, o) =>
								tx.page(
									inbox,
									query(Inbox).where((row) => eq(row.person, person)),
									n,
									o,
								),
							)
						).map((row) => row.item),
					ctx,
				),
			allTones: (_args, ctx) =>
				guarded(
					async (tx) =>
						(await every((n, o) => tx.page(tones, query(Tones), n, o))).map((row) => ({
							member: row.member,
							tone: row.tone,
						})),
					ctx,
				),
			putTone: ({ member, tone }, ctx) =>
				guarded(async (tx) => {
					tx.put(tones, { member, tone });
					return null;
				}, ctx),
			putSummary: ({ log, summary }, ctx) =>
				guarded(async (tx) => {
					tx.put(summaries, { log, session: summary.session, summary });
					return null;
				}, ctx),
			add: ({ log, message }, ctx) =>
				guarded(async (tx) => {
					tx.put(messages, { log, ...message });
					return null;
				}, ctx),
			append: ({ log, author, text, person, request, scope, files: ids, starts: asked = [] }, ctx) =>
				guarded(async (tx) => {
					const key = request === undefined ? undefined : { scope: log as string, person, request: request.id };
					const sent = key === undefined ? undefined : (await tx.get(requests, key))?.sent;
					if (sent !== undefined) {
						if (sent.digest !== request!.digest) return { outcome: "conflict" as const, message: null };
						const row = await tx.get(messages, { log, id: sent.id });
						return { outcome: "repeat" as const, message: row === undefined ? null : asMessage(row) };
					}
					if (!(await ready(tx, scope, person, ids))) return { outcome: "unready" as const, message: null };
					const { items } = await tx.page(
						messages,
						query(Messages)
							.where((row) => eq(row.log, log))
							.orderBy((row) => row.id, "desc"),
						1,
					);
					const last = items[0];
					const message = {
						id: following(last?.id, uuidv7()),
						at: Math.max(epochNow(), last?.at ?? 0) as EpochMs,
						author,
						text,
						threads: [],
					};
					tx.put(messages, { log, ...message });
					for (const each of asked) {
						const start = { ...each, key: `${message.id}:${each.member}`, message: message.id, at: message.at };
						tx.put(starts, { key: start.key, start });
					}
					bind(tx, scope, ids, message.id);
					if (key !== undefined) tx.put(requests, { ...key, sent: { id: message.id, digest: request!.digest } });
					return { outcome: "new" as const, message };
				}, ctx),
			addNote: ({ person, text, request, scope, files: ids }, ctx) =>
				guarded(async (tx) => {
					const key = request === undefined ? undefined : { scope, person, request: request.id };
					const sent = key === undefined ? undefined : (await tx.get(requests, key))?.sent;
					if (sent !== undefined) {
						if (sent.digest !== request!.digest) return { outcome: "conflict" as const, note: null };
						const row = await tx.get(notes, { person, id: sent.id });
						const note = row && { id: row.id, at: row.at, text: row.text, edited: row.edited === 1 };
						return { outcome: "repeat" as const, note: note ?? null };
					}
					if (!(await ready(tx, scope, person, ids))) return { outcome: "unready" as const, note: null };
					const { items } = await tx.page(
						notes,
						query(Notes)
							.where((row) => eq(row.person, person))
							.orderBy((row) => row.id, "desc"),
						1,
					);
					const last = items[0];
					const at = Math.max(epochNow(), last?.at ?? 0) as EpochMs;
					const note = { id: following(last?.id, uuidv7()), at, text, edited: false };
					tx.put(notes, { person, ...note, edited: 0 });
					bind(tx, scope, ids, note.id);
					if (key !== undefined) tx.put(requests, { ...key, sent: { id: note.id, digest: request!.digest } });
					return { outcome: "new" as const, note };
				}, ctx),
			between: ({ log, after, before }, ctx) =>
				guarded(async (tx) => {
					const { items } = await tx.page(
						messages,
						query(Messages)
							.where((row) => and(eq(row.log, log), and(gt(row.id, after), lt(row.id, before))))
							.orderBy((row) => row.id, "desc"),
						1000,
					);
					return items.length;
				}, ctx),
			request: (key, ctx) => guarded(async (tx) => (await tx.get(requests, key))?.sent ?? null, ctx),
			putRequest: (row, ctx) =>
				guarded(async (tx) => {
					tx.put(requests, row);
					return null;
				}, ctx),
			counted: ({ session }, ctx) =>
				guarded(async (tx) => (await tx.get(counts, { session }))?.counted ?? null, ctx),
			putCounted: (row, ctx) =>
				guarded(async (tx) => {
					// Removed while it was counted: nothing is kept of it.
					if ((await tx.get(sessions, { session: row.session })) !== undefined) tx.put(counts, row);
					return null;
				}, ctx),
			addThread: ({ log, id, thread }, ctx) =>
				guarded(async (tx) => {
					const row = await tx.get(messages, { log, id });
					if (row !== undefined) tx.update(messages, { log, id }, { threads: [...row.threads, thread] });
					return null;
				}, ctx),
			older: ({ log, before }, ctx) =>
				guarded(async (tx) => {
					const { items } = await tx.page(
						messages,
						query(Messages)
							.where((row) => and(eq(row.log, log), lt(row.id, before)))
							.orderBy((row) => row.id, "desc"),
						PAGE + 1,
					);
					return { messages: items.slice(0, PAGE).map(asMessage), more: items.length > PAGE };
				}, ctx),
			agents: self.queries(
				members,
				{ map: asAgent, reads: memberColumns },
				{ all: (_args: Record<never, never>) => query(Members).orderBy((row) => row.handle, "asc") },
			),
			member: self.queries(
				members,
				{
					map: ({ handle, role, instructions, skills, files }) => ({ handle, role, instructions, skills, files }),
					reads: ["handle", "role", "instructions", "skills", "files"],
				},
				{ one: ({ member }: { member: MemberId }) => query(Members).where((row) => eq(row.member, member)) },
			),
			allAgents: (_args, ctx) =>
				guarded(async (tx) => (await every((n, o) => tx.page(members, query(Members), n, o))).map(asAgent), ctx),
			setMember: ({ member, value }, ctx) =>
				guarded(async (tx) => {
					tx.put(members, { member, ...value });
					return null;
				}, ctx),
			channel: self.queries(
				channels,
				{ map: ({ channel, log, roster }) => ({ channel, log, roster }), reads: channelColumns },
				{ one: ({ channel }: { channel: string }) => query(Channels).where((row) => eq(row.channel, channel)) },
			),
			channels: (_args, ctx) =>
				guarded(
					async (tx) =>
						(await every((n, o) => tx.page(channels, query(Channels), n, o))).map(({ channel, log, roster }) => ({
							channel,
							log,
							roster,
						})),
					ctx,
				),
			setChannel: (row, ctx) =>
				guarded(async (tx) => {
					tx.put(channels, row);
					return null;
				}, ctx),
			grants: self.queries(
				grants,
				{ map: ({ thing, rules }) => ({ thing, rules }), reads: ["thing", "rules"] },
				{ all: (_args: Record<never, never>) => query(Grants) },
			),
			allGrants: (_args, ctx) =>
				guarded(
					async (tx) =>
						(await every((n, o) => tx.page(grants, query(Grants), n, o))).map(({ thing, rules }) => ({
							thing,
							rules,
						})),
					ctx,
				),
			setGrant: ({ thing, rules }, ctx) =>
				guarded(async (tx) => {
					if (rules === null) tx.delete(grants, { thing });
					else tx.put(grants, { thing, rules });
					return null;
				}, ctx),
			opened: ({ session }, ctx) =>
				guarded(async (tx) => (await tx.get(sessions, { session }))?.opened ?? null, ctx),
			allOpened: (_args, ctx) =>
				guarded(
					async (tx) => (await every((n, o) => tx.page(sessions, query(Sessions), n, o))).map((row) => row.opened),
					ctx,
				),
			allPins: (_args, ctx) =>
				guarded(async (tx) => (await every((n, o) => tx.page(pins, query(Pins), n, o))).map(asPin), ctx),
			openedPage: ({ before }, ctx) =>
				guarded(async (tx) => {
					const { items } = await tx.page(
						sessions,
						query(Sessions)
							.where((row) => lt(row.session, before))
							.orderBy((row) => row.session, "desc"),
						PAGE_ROWS + 1,
					);
					return { rows: items.slice(0, PAGE_ROWS).map((row) => row.opened), more: items.length > PAGE_ROWS };
				}, ctx),
			channelOf: ({ channel }, ctx) =>
				guarded(async (tx) => {
					const row = await tx.get(channels, { channel });
					return row === undefined ? null : { channel, log: row.log, roster: row.roster };
				}, ctx),
			agent: ({ member }, ctx) =>
				guarded(async (tx) => {
					const row = await tx.get(members, { member });
					return row === undefined ? null : asAgent(row);
				}, ctx),
			item: ({ person, key }, ctx) =>
				guarded(async (tx) => (await tx.get(inbox, { person, key }))?.item ?? null, ctx),
			reached: (_args, ctx) =>
				self.tx(async (tx) => (await tx.get(reachedRows, { key: "sessions" }))?.version ?? "", ctx),
			setReached: ({ version }, ctx) =>
				guarded(async (tx) => {
					tx.put(reachedRows, { key: "sessions", version });
					return null;
				}, ctx),
			putStarted: ({ key, opened }, ctx) =>
				guarded(async (tx) => {
					tx.put(sessions, { session: opened.session, opened });
					tx.put(started, { key, session: opened.session });
					return null;
				}, ctx),
			startedAs: ({ key }, ctx) => guarded(async (tx) => (await tx.get(started, { key }))?.session ?? "", ctx),
			putStart: (start, ctx) =>
				guarded(async (tx) => {
					tx.put(starts, { key: start.key, start });
					return null;
				}, ctx),
			dropStart: ({ key }, ctx) =>
				guarded(async (tx) => {
					tx.delete(starts, { key });
					return null;
				}, ctx),
			allStarts: (_args, ctx) =>
				guarded(
					async (tx) => (await every((n, o) => tx.page(starts, query(Starts), n, o))).map((row) => row.start),
					ctx,
				),
			allFiles: (_args, ctx) =>
				guarded(async (tx) => (await every((n, o) => tx.page(files, query(Files), n, o))).map(asFile), ctx),
			updateOpened: (opened, ctx) =>
				guarded(async (tx) => {
					const now = await tx.get(sessions, { session: opened.session });
					if (now === undefined) return null;
					// Two writers may have read the same record: an answer marked posted stays so.
					const posted = Math.max(now.opened.posted, opened.posted);
					tx.put(sessions, { session: opened.session, opened: { ...opened, posted } });
					return null;
				}, ctx),
			putOpened: (opened, ctx) =>
				guarded(async (tx) => {
					tx.put(sessions, { session: opened.session, opened });
					return null;
				}, ctx),
			notes: ({ person, before }, ctx) =>
				guarded(async (tx) => {
					const { items } = await tx.page(
						notes,
						query(Notes)
							.where((row) => and(eq(row.person, person), lt(row.id, before)))
							.orderBy((row) => row.id, "desc"),
						PAGE + 1,
					);
					const found = items
						.slice(0, PAGE)
						.map(({ id, at, text, edited }) => ({ id, at, text, edited: edited === 1 }));
					return { notes: found, more: items.length > PAGE };
				}, ctx),
			putNote: ({ person, note }, ctx) =>
				guarded(async (tx) => {
					tx.put(notes, { person, ...note, edited: note.edited ? 1 : 0 });
					return null;
				}, ctx),
			editNote: ({ person, id, text }, ctx) =>
				guarded(async (tx) => {
					if ((await tx.get(notes, { person, id })) === undefined) return false;
					tx.update(notes, { person, id }, { text, edited: 1 });
					return true;
				}, ctx),
			deleteNote: ({ person, id }, ctx) =>
				guarded(async (tx) => {
					if ((await tx.get(notes, { person, id })) === undefined) return false;
					tx.delete(notes, { person, id });
					return true;
				}, ctx),
			file: ({ scope, id }, ctx) =>
				guarded(async (tx) => {
					const row = await tx.get(files, { scope, id });
					return row === undefined ? null : asFile(row);
				}, ctx),
			filesOf: ({ scope }, ctx) =>
				guarded(
					async (tx) =>
						(
							await every((n, o) =>
								tx.page(
									files,
									query(Files).where((row) => eq(row.scope, scope)),
									n,
									o,
								),
							)
						).map(asFile),
					ctx,
				),
			putFile: (row, ctx) =>
				guarded(async (tx) => {
					tx.put(files, row);
					return null;
				}, ctx),
			dropFile: ({ scope, id }, ctx) =>
				guarded(async (tx) => {
					tx.delete(files, { scope, id });
					return null;
				}, ctx),
			clear: ({ log }, ctx) =>
				guarded(async (tx) => {
					tx.deleteWhere(messages, (row) => eq(row.log, log));
					tx.deleteWhere(summaries, (row) => eq(row.log, log));
					tx.deleteWhere(requests, (row) => eq(row.scope, log as string));
					return null;
				}, ctx),
			clearChannel: ({ channel }, ctx) =>
				guarded(async (tx) => {
					tx.delete(channels, { channel });
					return null;
				}, ctx),
			forget: ({ sessions: gone, channel, member }, ctx) =>
				guarded(async (tx) => {
					// Read all before the first write.
					const all = <T>(table: unknown, q: unknown) =>
						every<T>((n, o) => tx.page(table as never, q as never, n, o) as never);
					const ids = new Set(gone);
					const items = (
						await all<{ person: string; key: string; item: { session: string } }>(inbox, query(Inbox))
					).filter((row) => ids.has(row.item.session));
					const rules = (await all<{ thing: string; rules: readonly object[] }>(grants, query(Grants))).map(
						(row) => ({
							row,
							left: row.rules.filter(
								(rule) =>
									!(channel !== "" && "channel" in rule && rule.channel === channel) &&
									!(member !== "" && "member" in rule && rule.member === member),
							),
						}),
					);
					const asked = (await all<{ key: string; start: Static<typeof Start> }>(starts, query(Starts))).filter(
						(row) =>
							(channel !== "" && row.start.channel === channel) ||
							(member !== "" && row.start.member === member),
					);
					const approved = [];
					const denied = [];
					for (const session of ids) {
						approved.push(
							...(await every((n, o) =>
								tx.page(
									approvals,
									query(Approvals).where((row) => eq(row.session, session)),
									n,
									o,
								),
							)),
						);
						denied.push(
							...(await every((n, o) =>
								tx.page(
									denials,
									query(Denials).where((row) => eq(row.session, session)),
									n,
									o,
								),
							)),
						);
					}
					for (const { person, key } of items) tx.delete(inbox, { person, key });
					for (const { row, left } of rules)
						if (left.length !== row.rules.length) tx.put(grants, { thing: row.thing, rules: left } as never);
					const begun = (await all<{ key: string; session: string }>(started, query(Started))).filter((row) =>
						ids.has(row.session),
					);
					for (const row of asked) tx.delete(starts, { key: row.key });
					for (const { key } of begun) tx.delete(started, { key });
					for (const { session, request } of approved) tx.delete(approvals, { session, request });
					for (const { session, digest } of denied) tx.delete(denials, { session, digest });
					for (const session of ids) {
						tx.delete(sessions, { session });
						tx.delete(pins, { key: session });
						tx.delete(counts, { session });
						tx.deleteWhere(runs, (row) => eq(row.session, session));
						tx.deleteWhere(doings, (row) => eq(row.session, session));
					}
					if (channel !== "") tx.delete(channels, { channel });
					if (member !== "") tx.delete(tones, { member });
					return null;
				}, ctx),
			clearMember: ({ member }, ctx) =>
				guarded(async (tx) => {
					tx.delete(members, { member });
					return null;
				}, ctx),
		};
	});
}
