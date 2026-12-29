// What other plugins use (`isagi-environments/link`): the registries they contribute connectors, token sources and
// observers to, and `Link`, their server code's way to environments. Importing this does not require the plugin.
import {
	arr,
	bool,
	int,
	lit,
	map,
	method,
	nul,
	obj,
	opt,
	type Schema,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import type { Request } from "./engine.ts";
import { envPlugin } from "./plugin.ts";
import type { Effect, Mode } from "./rules.ts";
import type { TokenSource } from "./source.ts";

export type { Request } from "./engine.ts";
export type { Effect, Mode } from "./rules.ts";
export type { Field, SecretSpec, SourceContext, Token, TokenSource } from "./source.ts";
export { expiryOf, pointer, SourceError } from "./source.ts";

export const ENVIRONMENT_KIND = "isagi.environments.environment";

// A plugin contributes to a registry once, with all it has: `self.contribute(Connectors, [a, b])`.

/** An agent tool over an environment. Contribute it in both `server.ts` and `worker.ts`. */
export type Connector<Input = never> = {
	/** Unique, like `services.list`; the agent's tool is `env_services_list`. */
	readonly name: string;
	readonly title: string;
	readonly description: string;
	/** An object schema, without `environment`, which every tool gets. */
	readonly input: Schema<unknown>;
	/** Declared here, never by the agent. Left out: `change`. */
	readonly effect?: Effect;
	/** One line for the person asked about a call. */
	summary(input: Input): string;
	request(input: Input): Request;
};

export const Connectors = envPlugin.registry<readonly Connector[], readonly Connector[]>("connectors", { version: 1 });
export const TokenSources = envPlugin.registry<readonly TokenSource[], readonly TokenSource[]>("sources", {
	version: 1,
});

/** Told on the server when a person is asked about a call, and when that ends. */
export type Observer = {
	/**
	 * How the session's agent may use `environment` by this plugin's grants as they are now; `undefined`: not its
	 * session. Asked at every check, so a grant taken back holds before the session is bound again.
	 */
	grant?(root: unknown, event: { session: string; environment: string }): Promise<Mode | undefined>;
	asked(root: unknown, event: { session: string; request: string; tool: string }): Promise<void>;
	settled(root: unknown, event: { session: string; request: string; status: Status }): Promise<void>;
};
export const Status = union([lit("approved"), lit("denied"), lit("closed")]);
export type Status = Static<typeof Status>;
export const Observers = envPlugin.registry<readonly Observer[], readonly Observer[]>("observers", { version: 1 });

const ModeSchema = union([lit("allow"), lit("ask"), lit("off")]);

export const Summary = obj({
	id: str(),
	name: str(),
	colour: str(),
	production: bool(),
	enabled: bool(),
	source: str(),
	validUntil: int(),
	error: str(),
});
export type Summary = Static<typeof Summary>;

/** The environment a session's tools use. `mode`: the tool grant; the stricter of it and the environment's rule wins. */
export const Binding = obj({ environment: str(), channel: str(), agent: str(), mode: ModeSchema });
export type Binding = Static<typeof Binding>;

export const Link = envPlugin.local("link", {
	version: 1,
	params: {},
	members: {
		list: method(obj({}), arr(Summary)),
		/** `environment: null`: the session has none. */
		bind: method(
			obj({ session: str(), environment: union([str(), nul()]), channel: str(), agent: str(), mode: ModeSchema }),
		),
		binding: method(obj({ session: str() }), union([Binding, nul()])),
		/** For server code. No person is asked: the caller is trusted plugin code. Audited. */
		request: method(
			obj({
				environment: str(),
				method: str(),
				path: str(),
				query: opt(map(str())),
				headers: opt(map(str())),
				body: opt(str()),
				by: str(),
			}),
			obj({ status: int(), headers: map(str()), body: str() }),
		),
	},
});
