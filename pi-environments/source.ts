// What gets a token. A plugin adds its own by contributing a `TokenSource` to `TokenSources`; `conformance.ts` tries
// one. A source is handed its settings, its secrets one at a time and the guarded `send`: it keeps nothing.

export type Field = { readonly key: string; readonly label: string; readonly hint?: string; readonly lines?: boolean };
export type SecretSpec = { readonly name: string; readonly label: string; readonly required: boolean };

export type SourceContext = {
	readonly settings: Readonly<Record<string, string>>;
	/** A saved secret, or `undefined`. */
	secret(name: string): Promise<string | undefined>;
	/** A request under the environment's host rules. */
	send(request: {
		url: string;
		method: string;
		headers: Record<string, string>;
		body?: string | undefined;
	}): Promise<{ status: number; body: string }>;
	now(): number;
};

/** `expiresAt`: epoch ms. */
export type Token = { readonly token: string; readonly expiresAt: number };

export type TokenSource = {
	readonly id: string;
	readonly title: string;
	readonly fields: readonly Field[];
	readonly secrets: readonly SecretSpec[];
	/** How long before expiry a new one is fetched. */
	marginMs?(settings: Readonly<Record<string, string>>): number;
	get(context: SourceContext): Promise<Token>;
	/** The service refused the token it gave. */
	invalidate?(): void;
};

/** A failure whose words are safe to show: they hold nothing the service or a secret said. */
export class SourceError extends Error {}

const need = async (context: SourceContext, name: string) => {
	const value = await context.secret(name);
	if (value === undefined) throw new SourceError(`The secret "${name}" is not saved.`);
	return value;
};

export const fixed: TokenSource = {
	id: "fixed",
	title: "A fixed secret",
	fields: [],
	secrets: [{ name: "token", label: "Token", required: true }],
	// Read again each hour, so a replaced secret is picked up even without an edit.
	get: async (context) => ({ token: await need(context, "token"), expiresAt: context.now() + 3_600_000 }),
};

const DEFAULT_LIFE = 300_000;

/** An expiry as services write them: seconds from now, epoch seconds or ms, or a date. */
export function expiryOf(value: unknown, now: number): number {
	if (value === undefined) return now + DEFAULT_LIFE;
	const number = typeof value === "number" ? value : /^\d+$/.test(String(value)) ? Number(value) : undefined;
	let at: number;
	if (number !== undefined) at = number > 1e12 ? number : number > 1e9 ? number * 1000 : now + number * 1000;
	else at = typeof value === "string" ? Date.parse(value) : Number.NaN;
	if (!Number.isFinite(at)) throw new SourceError("The token's expiry could not be read.");
	// Already past by our clock (the clocks differ): held briefly, not fetched again for every call.
	return Math.min(Math.max(at, now + 10_000), now + 24 * 3_600_000);
}

export function pointer(value: unknown, path: string): unknown {
	let at = value;
	for (const part of path.split("/").slice(1)) {
		const key = part.replaceAll("~1", "/").replaceAll("~0", "~");
		if (typeof at !== "object" || at === null || !Object.hasOwn(at, key)) return undefined;
		at = (at as Record<string, unknown>)[key];
	}
	return at;
}

export const httpSource: TokenSource = {
	id: "http",
	title: "Ask a token service",
	fields: [
		{ key: "url", label: "Token URL", hint: "Its host must be an allowed host." },
		{ key: "method", label: "Method", hint: "POST" },
		{
			key: "headers",
			label: "Headers",
			hint: "One `Name: value` a line. {secret:key} puts a saved secret.",
			lines: true,
		},
		{ key: "body", label: "Body", lines: true },
		{ key: "tokenPointer", label: "Token at", hint: "/access_token" },
		{ key: "expiresPointer", label: "Expiry at", hint: "/expires_in" },
		{ key: "margin", label: "Fetch again this many seconds early", hint: "60" },
	],
	secrets: [
		{ name: "key", label: "Key", required: false },
		{ name: "secret", label: "Second secret", required: false },
	],
	marginMs: (settings) => Math.max(0, Number(settings.margin || 60) || 60) * 1000,
	async get(context) {
		const { settings } = context;
		const fill = async (text: string) => {
			let out = "";
			let from = 0;
			for (const found of text.matchAll(/\{secret:([a-z]+)\}/g)) {
				out += text.slice(from, found.index) + (await need(context, found[1]!));
				from = found.index + found[0].length;
			}
			return out + text.slice(from);
		};
		const headers: Record<string, string> = {};
		for (const line of (settings.headers ?? "").split(/\r?\n/)) {
			if (line.trim() === "") continue;
			const at = line.indexOf(":");
			if (at < 1) throw new SourceError("A token header is not `Name: value`.");
			headers[line.slice(0, at).trim()] = await fill(line.slice(at + 1).trim());
		}
		const body = settings.body ? await fill(settings.body) : undefined;
		const request = { url: settings.url ?? "", method: (settings.method || "POST").toUpperCase(), headers, body };
		const answer = await context.send(request);
		if (answer.status < 200 || answer.status > 299)
			throw new SourceError(`The token service answered ${answer.status}.`);
		let json: unknown;
		try {
			json = JSON.parse(answer.body);
		} catch {
			throw new SourceError("The token service did not answer with JSON.");
		}
		const token = pointer(json, settings.tokenPointer || "/access_token");
		if (typeof token !== "string" || !/^[\x21-\x7e]{4,8000}$/.test(token))
			throw new SourceError("No usable token in the answer.");
		return { token, expiresAt: expiryOf(pointer(json, settings.expiresPointer || "/expires_in"), context.now()) };
	},
};
