// Tokens in memory and requests made with them. No store and no Roam: the server hands it settings, secrets and a clock.
import type { Config } from "./config.ts";
import { HEADER } from "./config.ts";
import { callerHeaders, join, Refused, redact, type Sent, send } from "./net.ts";
import { SourceError, type Token, type TokenSource } from "./source.ts";

/** An environment as a call needs it. `revision` moves with every change to its settings or secrets. */
export type Env = {
	readonly id: string;
	readonly revision: number;
	readonly config: Config;
	readonly source: TokenSource | undefined;
	secret(name: string): Promise<string | undefined>;
};

export type Request = {
	readonly method: string;
	readonly path: string;
	readonly query?: Readonly<Record<string, string>> | undefined;
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly body?: string | undefined;
};

export const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"];
/** Only these are sent a second time. */
const REPEATABLE = ["GET", "HEAD"];

type Held = {
	revision: number;
	token?: Token | undefined;
	fetching?: Promise<Token> | undefined;
	failures: number;
	retryAt: number;
	/** Secrets sent to the token service, to take out of answers. */
	used: string[];
	error: string;
};

const STEP = Symbol.for("isagi.environments.step");

export function engine(now: () => number = Date.now) {
	const held = new Map<string, Held>();
	const of = (env: Env) => {
		let entry = held.get(env.id);
		if (entry === undefined || entry.revision !== env.revision) {
			entry = { revision: env.revision, failures: 0, retryAt: 0, used: [], error: "" };
			held.set(env.id, entry);
		}
		return entry;
	};
	const limits = (env: Env) => ({
		allow: env.config,
		timeoutMs: env.config.timeoutMs,
		maxBytes: env.config.maxBytes,
	});

	/** The token, fetched when none is held or it is about to end; one fetch at a time. */
	async function token(env: Env): Promise<string> {
		const entry = of(env);
		const source = env.source;
		if (source === undefined) throw new SourceError("The token source is not installed.");
		const margin = source.marginMs?.(env.config.settings) ?? 60_000;
		const have = entry.token;
		// A token shorter-lived than the margin is used to its half.
		if (have !== undefined && now() < have.expiresAt - Math.min(margin, (have.expiresAt - entry.retryAt) / 2))
			return have.token;
		if (entry.fetching !== undefined) return (await entry.fetching).token;
		if (entry.failures > 0 && now() < entry.retryAt) throw new SourceError(entry.error);
		// A token lives in memory alone: stopped mid-fetch, nothing is half kept. A test stops the process here.
		(globalThis as { [STEP]?: (name: string) => void })[STEP]?.("token");
		entry.fetching = source
			.get({
				settings: env.config.settings,
				now,
				secret: async (name) => {
					const value = await env.secret(name);
					if (value !== undefined && !entry.used.includes(value)) entry.used.push(value);
					return value;
				},
				send: ({ url, ...rest }) => {
					let to: URL;
					try {
						to = new URL(url);
					} catch {
						throw new SourceError("The token URL is not an address.");
					}
					return send({ url: to, ...rest, ...limits(env) });
				},
			})
			.then((got) => {
				entry.token = got;
				entry.failures = 0;
				// While a token is held, `retryAt` is when it was got.
				entry.retryAt = now();
				entry.error = "";
				return got;
			})
			.catch((error: unknown) => {
				entry.token = undefined;
				entry.failures += 1;
				entry.retryAt = now() + Math.min(60_000, 1000 * 2 ** (entry.failures - 1));
				// Only our own words: a source's or a socket's could hold anything.
				const why = error instanceof SourceError || error instanceof Refused ? error.message : "";
				entry.error = `Can't get a token. ${redact(why, entry.used)}`.trim();
				throw new SourceError(entry.error);
			})
			.finally(() => {
				entry.fetching = undefined;
			});
		return (await entry.fetching).token;
	}

	/** The URL a request would go to, refused as `request` would refuse it. */
	function url(env: Env, request: Request): URL {
		if (!env.config.enabled) throw new Refused("The environment is turned off.");
		if (env.config.baseUrl === "") throw new Refused("The environment has no base URL.");
		if (!METHODS.includes(request.method)) throw new Refused("That method is not used.");
		return join(env.config.baseUrl, request.path, request.query);
	}

	async function request(env: Env, asked: Request): Promise<Sent> {
		const to = url(env, asked);
		const [, name, template] = HEADER.exec(env.config.header)!;
		const headers = callerHeaders(asked.headers ?? {}, name!);
		const seen: string[] = [];
		const once = async () => {
			const value = await token(env);
			const header = template!.replaceAll("{token}", value);
			seen.push(value, header);
			const all = { ...headers, [name!]: header };
			return send({ url: to, method: asked.method, headers: all, body: asked.body, ...limits(env) });
		};
		try {
			let answer = await once();
			if (answer.status === 401) {
				const entry = of(env);
				entry.token = undefined;
				env.source?.invalidate?.();
				if (REPEATABLE.includes(asked.method)) answer = await once();
			}
			const secrets = [...seen, ...of(env).used];
			const clean = (text: string) => redact(text, secrets);
			return {
				status: answer.status,
				headers: Object.fromEntries(Object.entries(answer.headers).map(([k, v]) => [k, clean(v)])),
				body: clean(answer.body),
			};
		} catch (error) {
			if (error instanceof SourceError || error instanceof Refused)
				throw new Refused(redact(error.message, [...seen, ...of(env).used]));
			throw new Refused("The request failed.");
		}
	}

	return {
		token,
		url,
		request,
		/** What is known of the token, never the token. */
		status(id: string): { readonly validUntil: number; readonly error: string } {
			const entry = held.get(id);
			return { validUntil: entry?.token?.expiresAt ?? 0, error: entry?.error ?? "" };
		},
		clear(id?: string) {
			if (id === undefined) held.clear();
			else held.delete(id);
		},
	};
}
export type Engine = ReturnType<typeof engine>;
