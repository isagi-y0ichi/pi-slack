// What v0.4 adds beside the kinds: services of their own, so no kind's contract changes. `SlackGate` is the worker's
// (may this call run?), `SlackFeed` one session's run and approvals (for whoever may read it), `SlackDesk` one
// person's inbox and the agents' colours. Data only.
import {
	arr,
	bool,
	EpochMs,
	int,
	lit,
	method,
	nul,
	obj,
	opt,
	PersonId,
	type RequestId,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { wantsOf } from "./args.ts";
import { messages } from "./messages.ts";
import { slackPlugin } from "./plugin.ts";

/** The most characters of a call's arguments a person is asked about: longer ones can't be shown whole. */
export const ARGS_MAX = 20_000;

/** The most characters of the words a person denies a call with. */
export const REASON_MAX = 500;

/** Run this call? Admins and Editors of the channel answer; an agent never can (answers are a signed-in person's). */
export const ToolApproval = slackPlugin.request("tool-call", {
	// 2: the answer may carry a reason. A changed schema needs a raise, or an upgraded Pi refuses it.
	version: 2,
	// A version-1 request or answer reads as it is: the new field is optional.
	migrate: { input: (old) => old as never, answer: (old) => old as never },
	input: obj({ agent: str({ max: 40 }), tool: str({ max: 200 }), arguments: str({ max: ARGS_MAX }) }),
	answer: obj({ allow: bool(), reason: opt(str({ max: REASON_MAX })) }),
	answeredBy: { atLeast: "editor" as never },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("approvalTitle"),
	// The card's own words (`call-card.tsx`), so Roam's thread frame and the card say the same.
	describe: ({ agent, tool }) => `@${agent} wants to ${wantsOf(tool)}`,
	waiting: "Waiting for a person to approve this call",
});

/** A call a person was asked about, as the logs, the Work tab and the inbox show it. */
export const Approval = obj({
	request: str(),
	session: str(),
	agent: str(),
	tool: str(),
	at: EpochMs,
	status: union([lit("open"), lit("approved"), lit("denied"), lit("closed")]),
	decided: int(),
});
export type Approval = Static<typeof Approval>;

/** What a run is doing now, from its latest tool call: a verb and a short name, never arguments. */
export const Doing = obj({ call: str(), act: str(), target: str() });
export type Doing = Static<typeof Doing>;

/** One agent's run in a channel thread. */
export const Run = obj({
	session: str(),
	handle: str(),
	channel: str(),
	origin: str(),
	/** The first line of what it was asked. */
	task: str(),
	/** Who asked: a person's name, or the delegating admin's handle. */
	by: str(),
	/** The admin's thread it was delegated from, `""`: none. */
	parent: str(),
	started: EpochMs,
	ended: int(),
});
export type Run = Static<typeof Run>;

export const Item = obj({
	id: str(),
	key: str(),
	at: EpochMs,
	kind: union([lit("approval"), lit("asked"), lit("failed"), lit("finished"), lit("cap")]),
	agent: str(),
	channel: str(),
	session: str(),
	origin: str(),
	request: str(),
	tool: str(),
	outcome: union([lit(""), lit("approved"), lit("denied"), lit("stopped"), lit("resolved")]),
	resolved: int(),
	read: bool(),
});
export type Item = Static<typeof Item>;

const Request = str<RequestId>();

export const SlackGate = slackPlugin.remote("gate", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		check: method(
			obj({ tool: str(), digest: str() }),
			obj({ ask: bool(), agent: str(), denied: bool(), block: str() }),
		),
		/** The call now running, `null`: it ended. */
		doing: method(obj({ doing: union([Doing, nul()]) })),
		denied: method(obj({ digest: str() })),
		asked: method(obj({ request: Request, tool: str() })),
		settled: method(obj({ request: Request, status: union([lit("approved"), lit("denied"), lit("closed")]) })),
		/** The agent asked the person something. */
		question: method(obj({})),
		ended: method(obj({ kind: union([lit("answered"), lit("failed"), lit("stopped")]) })),
	},
});

export const SlackFeed = slackPlugin.remote("feed", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { runs: arr(Run), approvals: arr(Approval), earlier: bool(), doing: union([Doing, nul()]) },
});

export const SlackDesk = slackPlugin.remote("desk", {
	version: 1,
	params: { person: PersonId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { items: arr(Item), earlier: bool(), tones: arr(obj({ member: str(), tone: int() })) },
	methods: {
		readAll: method(obj({})),
		/** Gives every agent without a colour one, the one fewest have. */
		settle: method(obj({})),
	},
});
