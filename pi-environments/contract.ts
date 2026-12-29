// The environment thing and the approval of one call. Holds no token and no secret: a secret goes in by `setSecret`
// and only its name is ever read back.
import {
	admin,
	arr,
	bool,
	EpochMs,
	editor,
	int,
	method,
	obj,
	opt,
	type RequestId,
	Server,
	SessionId,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { Config } from "./config.ts";
import { Status } from "./link.ts";
import { messages } from "./messages.ts";
import { envPlugin } from "./plugin.ts";

export const SourceInfo = obj({
	id: str(),
	title: str(),
	fields: arr(obj({ key: str(), label: str(), hint: str(), lines: bool() })),
	secrets: arr(obj({ name: str(), label: str(), required: bool() })),
});
export type SourceInfo = Static<typeof SourceInfo>;

/** What a page shows of an environment. `validUntil` 0: no token is held. */
export const View = obj({
	config: Config,
	saved: arr(str()),
	validUntil: int(),
	error: str(),
	sources: arr(SourceInfo),
});
export type View = Static<typeof View>;

/** One request made, without bodies or secrets. */
export const Entry = obj({
	id: str(),
	at: EpochMs,
	agent: str(),
	channel: str(),
	tool: str(),
	method: str(),
	host: str(),
	path: str(),
	status: int(),
	ms: int(),
	by: str(),
});
export type Entry = Static<typeof Entry>;

const EnvironmentKindV1 = envPlugin.thing("environment", {
	version: 1,
	make: { atLeast: editor, for: "people" },
	state: { view: View },
	methods: {
		set: method(Config),
		setSecret: method(obj({ name: str({ max: 40 }), value: str({ min: 1, max: 8000 }) })),
		removeSecret: method(obj({ name: str({ max: 40 }) })),
		test: method(obj({}), obj({ ok: bool(), message: str() })),
		audit: method(obj({ before: str() }), obj({ entries: arr(Entry), more: bool() })),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["view", "audit"], atLeast: viewer, for: "people" },
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "set", "setSecret", "removeSecret", "test"],
			atLeast: editor,
			for: "people",
		},
	},
	input: obj({ name: str({ min: 1, max: 40 }) }),
});

/**
 * 2: changing and testing are an Admin's. Whoever can change an address could have a stored secret sent to it, or take
 * production's guard off. Roles are stored, ticks are not, so an Editor given one before has no such power now.
 */
// Only who has a tick changes: no member does, so the edit is none and the kind's types are version 1's. Chord's types
// have no way to say "no edit", hence the casts.
export const EnvironmentKind = EnvironmentKindV1.evolve(
	((e: unknown) => e) as never,
	{
		atLeast: { edit: admin },
	} as never,
) as unknown as typeof EnvironmentKindV1;

/** Everything a person is shown of the one call they are asked about. */
export const Card = obj({
	environment: str(),
	name: str(),
	production: bool(),
	colour: str(),
	agent: str(),
	tool: str(),
	title: str(),
	method: str(),
	host: str(),
	path: str(),
	summary: str(),
	fields: arr(obj({ name: str(), value: str() })),
	body: str(),
	/** The whole address. Absent on a request raised before it did, which shows `host` and `path`. */
	url: opt(str()),
	/** Every header sent, the token's with its value left out. */
	headers: opt(arr(obj({ name: str(), value: str() }))),
});
export type Card = Static<typeof Card>;

export const EnvCall = envPlugin.request("call", {
	// 2: the answer may carry a reason. 3: the card has the address and the headers.
	version: 3,
	// An older request or answer reads as it is: each new field is optional.
	migrate: { input: (old) => old as never, answer: (old) => old as never },
	input: Card,
	answer: obj({ allow: bool(), reason: opt(str({ max: 500 })) }),
	answeredBy: { atLeast: editor },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("approve"),
	describe: ({ agent, title, name }) => `@${agent} wants to ${title.toLowerCase()} in ${name}`,
	waiting: "Waiting for a person to approve this call",
});

/** A session's worker: may this call run, and run it. The server alone holds the token and makes the request. */
export const Calls = envPlugin.remote("calls", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		check: method(
			obj({ call: str(), tool: str(), input: str(), environment: str() }),
			obj({ decision: str(), reason: str(), card: arr(Card) }),
		),
		asked: method(obj({ call: str(), request: str<RequestId>(), tool: str() })),
		settled: method(obj({ call: str(), status: Status })),
		/** The run ended: what a person denied in it may be asked about again. */
		ended: method(obj({})),
		run: method(obj({ call: str(), tool: str(), input: str(), environment: str() }), obj({ text: str() })),
	},
});
