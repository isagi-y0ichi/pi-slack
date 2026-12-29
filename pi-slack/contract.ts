// The plugin's kinds: the channel (a workspace), its message log (content) and the agent member (configuration).
// Data only: every facet imports it.

import {
	admin,
	arr,
	bool,
	EpochMs,
	editor,
	type IdOf,
	int,
	lit,
	method,
	nul,
	obj,
	opt,
	PersonId,
	participant,
	SessionId,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { Summary } from "isagi-environments/link";
import { FileIds } from "./contract-files.ts";
import { FACE_MAX } from "./faces.ts";
import type { Rule } from "./grants.ts";
import { HANDLE_PATTERN } from "./mentions.ts";
import { messages } from "./messages.ts";
import { PRODUCT } from "./name.ts";
import { slackPlugin } from "./plugin.ts";

/** The app (`isagi.slack.app`). */
export const SlackApp = slackPlugin.app("app");

/** A channel: a workspace with one fixed message log, opening with the app. */
export const Channel = slackPlugin.workspace("channel", {
	leaf: false,
	make: { atLeast: editor },
	input: obj({}),
	showsThings: true,
});

/** The most characters of one message. */
export const TEXT_MAX = 4000;

/** The most messages a page of the log holds. */
export const PAGE = 50;

/** Who wrote a message: set by the server from the caller. */
export const Author = union([
	obj({ kind: lit("person"), person: PersonId, name: str() }),
	obj({ kind: lit("agent"), session: SessionId, name: str() }),
]);

/** A thread a mention started; `session: null`: the poster may not start one here. */
export const Thread = obj({ handle: str(), session: union([SessionId, nul()]) });

/** A thread a mention started (see `Thread`). */
export type Thread = Static<typeof Thread>;

/** One message of a channel. */
export const Message = obj({ id: str(), at: EpochMs, author: Author, text: str(), threads: arr(Thread) });

/** One message of a channel (see `Message`). */
export type Message = Static<typeof Message>;

/** What a thread holds: how many messages, when the first and last were written and who wrote them. */
export const ThreadSummary = obj({
	session: str(),
	count: int(),
	first: int(),
	last: int(),
	people: arr(obj({ kind: str(), name: str() })),
});
export type ThreadSummary = Static<typeof ThreadSummary>;

/** The sender's number of one send: a retry repeats it. */
export const RequestKey = str({ min: 1, max: 200 });

/** A channel's message log: append-only. */
export const LogKind = slackPlugin.thing("log", {
	version: 1,
	make: { atLeast: editor },
	state: {
		/** The newest messages, newest first. */
		recent: arr(Message),
		/** Whether older ones exist. */
		more: bool(),
		/** What the server last read in each thread of the channel. */
		threads: arr(ThreadSummary),
	},
	methods: {
		/** Appends the caller's message; a person's mentions start threads. */
		post: method(
			obj({
				text: str({ max: TEXT_MAX }),
				files: opt(FileIds),
				request: opt(RequestKey),
				/** The environment this message and the threads it starts use; `channel`: its name, for the audit. */
				environment: opt(obj({ id: str({ max: 100 }), channel: str({ max: 100 }) })),
			}),
			obj({ id: str(), threads: arr(Thread) }),
		),
		/** The page of messages older than message `before`, newest first. */
		older: method(obj({ before: str() }), obj({ messages: arr(Message), more: bool() })),
		/** How many messages lie between two, up to 1,000. */
		missed: method(obj({ after: str(), before: str() }), obj({ count: int() })),
		/** Reads these threads of the channel again. */
		refresh: method(obj({ sessions: arr(str(), { max: 100 }) })),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["recent", "more", "threads", "older", "missed", "refresh"],
			atLeast: viewer,
		},
		write: { label: messages.message("tickPost"), gives: ["read", "post"], atLeast: participant },
	},
});

/** A log's id. */
export type LogId = IdOf<typeof LogKind>;
export const LogId = str<LogId>();

/** An agent member's fields. */
export const MemberFields = {
	handle: str({ min: 1, max: 32, pattern: HANDLE_PATTERN }),
	role: str({ max: 200 }),
	instructions: str({ max: 20_000 }),
	skills: arr(str({ min: 1, max: 200 }), { max: 50 }),
	files: arr(str({ min: 1, max: 1000 }), { max: 100 }),
};

/** A picked face, or 0 for an automatic one. */
export const Face = int({ min: 0, max: FACE_MAX });

/** An agent member as one value. */
export const Member = obj(MemberFields);

/** An agent member as one value (see `Member`). */
export type Member = Static<typeof Member>;

/**
 * An agent member: who answers `@handle`. It comes down like any thing: one living in Pi is in every channel, one living
 * in a channel only there. It changes what agents do, so agents edit and make only at Admin.
 */
export const MemberKind = slackPlugin.thing("agent", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	state: MemberFields,
	methods: {
		set: method(Member),
		/** Picks a face (see `faces.ts`), or 0: automatic, from the handle. */
		setFace: method(obj({ face: Face })),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["handle", "role", "instructions", "skills", "files"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "set", "setFace"],
			atLeast: { people: editor, agents: admin },
		},
	},
	input: obj({
		handle: MemberFields.handle,
		role: opt(MemberFields.role),
		instructions: opt(MemberFields.instructions),
		skills: opt(MemberFields.skills),
		files: opt(MemberFields.files),
		face: opt(Face),
	}),
});

/** An agent member's id. */
export type MemberId = IdOf<typeof MemberKind>;
export const MemberId = str<MemberId>();

/** How far a person has read a channel: the newest message's time. */
export const SeenAt = slackPlugin.mark("seen-at", int({ min: 0 }), 0, { rises: true });

/** A channel's members and its one admin. */
export const Roster = obj({ members: arr(MemberId), admin: union([MemberId, nul()]) });
export type Roster = Static<typeof Roster>;

/** Membership of a channel: a fixed thing of it. Only people change it. */
export const RosterKind = slackPlugin.thing("roster", {
	version: 1,
	make: { atLeast: editor },
	state: { roster: Roster },
	methods: {
		add: method(obj({ members: arr(MemberId, { max: 50 }) })),
		remove: method(obj({ member: MemberId })),
		setAdmin: method(obj({ member: MemberId })),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["roster"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "add", "remove", "setAdmin"],
			atLeast: editor,
			for: "people",
		},
	},
});

/** An attached file as an agent sees it. */
export const Attached = obj({ id: str(), name: str(), size: int(), mime: str() });

/** What a read of an attached file answers: `data` is base64 for an image; `next` is where more text begins. */
export const AttachedPart = obj({ name: str(), mime: str(), data: str(), next: union([int(), nul()]) });

/** Made in every thread and direct message: publishes the agent's answer to its channel. */
export const ThreadKind = slackPlugin.thing("thread", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	state: {},
	methods: {
		/** Posts the session's newest final answer to its channel, once. The server reads it: a caller says nothing. */
		finished: method(obj({})),
		/** The files of the thread's channel its agent may read: on the message that asked and later ones. */
		attached: method(obj({}), obj({ files: arr(Attached) })),
		/** Part of one of them: text by bytes or lines, or an image whole. */
		readAttached: method(
			obj({
				id: str({ min: 1, max: 60 }),
				offset: opt(int({ min: 0 })),
				line: opt(int({ min: 1 })),
				lines: opt(int({ min: 1 })),
			}),
			AttachedPart,
		),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: [], atLeast: viewer },
		write: {
			label: messages.message("tickPost"),
			gives: ["read", "finished", "attached", "readAttached"],
			atLeast: participant,
		},
	},
});

/** The most delegations one message gets. */
export const DELEGATIONS_MAX = 6;

/** Made in the channel admin's threads only: what lets it delegate. */
export const OrchestratorKind = slackPlugin.thing("orchestrator", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	state: {},
	methods: {
		delegate: method(
			obj({ member: str({ max: 40 }), task: str({ min: 1, max: TEXT_MAX }), request: opt(RequestKey) }),
			obj({ thread: SessionId }),
		),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: [], atLeast: viewer },
		write: { label: messages.message("tickPost"), gives: ["read", "delegate"], atLeast: participant },
	},
});

export const Rules = arr(
	union([
		obj({ level: lit("global") }),
		obj({ level: lit("admin"), channel: str() }),
		obj({ level: lit("channel"), channel: str() }),
		obj({ level: lit("agent"), member: str() }),
	]),
	{ max: 200 },
);

export const Grant = obj({ thing: str(), rules: Rules });
export type Grant = { readonly thing: string; readonly rules: readonly Rule[] };

export const AgentRow = obj({ id: MemberId, ...MemberFields });
export type AgentRow = Static<typeof AgentRow>;

export const Found = obj({ channel: str(), name: str(), message: Message });
export type Found = Static<typeof Found>;

/** One of a person's notes to self. */
export const Note = obj({ id: str(), at: EpochMs, text: str(), edited: bool() });
export type Note = Static<typeof Note>;

/** What removing a channel, an agent or a direct message takes with it. */
export const Footprint = obj({
	messages: int(),
	threads: int(),
	conversations: int(),
	files: int(),
	inbox: int(),
	grants: int(),
	/** The channels an agent leaves. */
	channels: int(),
});
export type Footprint = Static<typeof Footprint>;

const Kind = union([lit("channel"), lit("agent"), lit("dm"), lit("notes")]);
const What = obj({ kind: Kind, id: str({ max: 200 }) });

/** The Pi-wide desk: the agent registry, grants, direct messages, notes and search. For people alone. */
export const OfficeKind = slackPlugin.thing("office", {
	version: 1,
	make: { atLeast: { people: admin, agents: admin } },
	input: obj({}),
	seed: { name: PRODUCT, input: {} },
	state: { agents: arr(AgentRow), grants: arr(Grant), pins: arr(obj({ key: str(), environment: str() })) },
	methods: {
		setGrant: method(obj({ thing: str(), rules: union([Rules, nul()]) })),
		openDm: method(obj({ member: MemberId }), obj({ session: SessionId })),
		/** The environments there are; `installed: false`: the plugin that holds them is not. */
		environments: method(obj({}), obj({ installed: bool(), list: arr(Summary) })),
		/** A person changes (or takes away) what a running thread or direct message uses. */
		setEnvironment: method(obj({ session: SessionId, environment: str(), channel: str({ max: 100 }) })),
		dms: method(obj({}), arr(obj({ member: MemberId, session: SessionId }))),
		/** The caller's own notes, newest first. */
		notes: method(obj({ before: opt(str()) }), obj({ notes: arr(Note), more: bool() })),
		addNote: method(obj({ text: str({ max: TEXT_MAX }), files: opt(FileIds), request: opt(RequestKey) }), Note),
		editNote: method(obj({ id: str(), text: str({ max: TEXT_MAX }) })),
		deleteNote: method(obj({ id: str() })),
		footprint: method(What, Footprint),
		/** Removes a channel, an agent or a direct message, and what is kept beside it. */
		remove: method(What),
		/** Writes it as Markdown, JSON and files into a folder of the Pi's data directory. */
		export: method(
			obj({ kind: Kind, id: str({ max: 200 }), name: str({ max: 200 }) }),
			obj({ folder: str(), messages: int(), files: int() }),
		),
		search: method(
			obj({
				query: str({ max: 500 }),
				zone: str({ max: 100 }),
				channels: arr(obj({ id: str(), name: str() }), { max: 500 }),
				before: opt(str()),
			}),
			obj({ results: arr(Found), next: union([str(), nul()]) }),
		),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["agents", "grants", "pins", "environments", "search", "footprint", "export"],
			atLeast: viewer,
			for: "people",
		},
		keep: {
			label: messages.message("tickPost"),
			gives: ["read", "notes", "addNote", "editNote", "deleteNote"],
			atLeast: viewer,
			for: "people",
		},
		use: {
			label: messages.message("tickPost"),
			gives: ["notes", "openDm", "dms", "setEnvironment"],
			atLeast: editor,
			for: "people",
		},
		manage: {
			label: messages.message("tickEdit"),
			gives: ["remove", "use", "setGrant"],
			atLeast: admin,
			for: "people",
		},
	},
});
