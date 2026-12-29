// The search language. Pure: the field checks what is typed with it and the server matches with it.

export const MODIFIERS = ["from", "in", "before", "after", "on", "has", "is", "env"] as const;
export type Modifier = (typeof MODIFIERS)[number];

/** One of each filter, as the Help page shows them. */
export const EXAMPLES = {
	from: "from:@reviewer",
	in: "in:#project",
	before: "before:2026-01-31",
	after: "after:yesterday",
	on: "on:today",
	has: "has:file",
	is: "is:thread",
	env: "env:staging",
} as const satisfies Record<Modifier, string>;

export const HAS_VALUES = ["link", "thread", "code", "file"] as const;
export const DAY_WORDS = ["today", "yesterday"] as const;

export type Term = { readonly key: Modifier | "text"; readonly value: string; readonly negated: boolean };

export type QueryError = {
	readonly code: "modifier" | "date" | "value" | "quote" | "empty";
	readonly token: string;
};

export type Parsed = { readonly terms: readonly Term[]; readonly error: QueryError | null };

/** What a term is matched against. */
export type Searched = {
	readonly text: string;
	/** The channel's name; `""` for a note. */
	readonly channel: string;
	/** A note to self. */
	readonly self?: boolean;
	readonly author: { readonly kind: "person" | "agent"; readonly name: string; readonly person?: string };
	/** The agents of the threads the message started. */
	readonly threads: readonly string[];
	/** The agent of the direct message it was said in. */
	readonly with?: string;
	readonly file?: boolean;
	/** The name of the environment the message was sent with. */
	readonly env?: string;
	/** The message's day (`YYYY-MM-DD`) in the viewer's time zone. */
	readonly day: string;
};

/** The day of `at` in time zone `zone`; an unknown zone reads as UTC. */
export function dayOf(at: number, zone: string): string {
	const options = { year: "numeric", month: "2-digit", day: "2-digit" } as const;
	try {
		return new Intl.DateTimeFormat("en-CA", { ...options, timeZone: zone }).format(at);
	} catch {
		return new Intl.DateTimeFormat("en-CA", { ...options, timeZone: "UTC" }).format(at);
	}
}

/** The day before `day`. */
function previous(day: string): string {
	return new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

function isDay(value: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const time = Date.parse(`${value}T00:00:00Z`);
	return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

/** The value of a term as it matches, or `null`: not one the modifier takes. */
function readValue(key: Modifier, raw: string, today: string): string | null {
	const value = raw.toLowerCase();
	switch (key) {
		case "from":
			return value === "me" || /^@[^\s@]+$/.test(value) ? value : null;
		case "in":
			return value === "me" || /^[#@][^\s#@]+$/.test(value) ? value : null;
		case "has":
			return (HAS_VALUES as readonly string[]).includes(value) ? value : null;
		case "is":
			return value === "thread" ? value : null;
		case "env":
			return /^[a-z0-9][a-z0-9-]{0,39}$/.test(value) ? value : null;
		default: {
			if (value === "today") return today;
			if (value === "yesterday") return previous(today);
			return isDay(value) ? value : null;
		}
	}
}

/** Reads `input`; `today` is the viewer's day. The first mistake is the error. */
export function parseQuery(input: string, today: string): Parsed {
	const terms: Term[] = [];
	const fail = (code: QueryError["code"], token: string): Parsed => ({ terms, error: { code, token } });
	for (const [token] of input.matchAll(/-?"[^"]*"?|[^\s"]+/g)) {
		const negated = token.length > 1 && token.startsWith("-");
		const body = negated ? token.slice(1) : token;
		if (body.startsWith('"')) {
			if (body.length < 2 || !body.endsWith('"')) return fail("quote", token);
			const phrase = body.slice(1, -1).toLowerCase();
			if (phrase !== "") terms.push({ key: "text", value: phrase, negated });
			continue;
		}
		const match = /^([a-z]+):(?!\/\/)(.*)$/i.exec(body);
		if (match === null) {
			terms.push({ key: "text", value: body.toLowerCase(), negated });
			continue;
		}
		const key = match[1]!.toLowerCase() as Modifier;
		if (!MODIFIERS.includes(key)) return fail("modifier", token);
		if (match[2] === "") return fail("empty", token);
		const value = readValue(key, match[2]!, today);
		if (value === null) return fail(key === "before" || key === "after" || key === "on" ? "date" : "value", token);
		terms.push({ key, value, negated });
	}
	return { terms, error: null };
}

function holds({ key, value }: Term, item: Searched, me: string): boolean {
	const agents = [...item.threads, ...(item.author.kind === "agent" ? [item.author.name] : [])];
	if (item.with !== undefined) agents.push(item.with);
	switch (key) {
		case "text":
			return item.text.toLowerCase().includes(value);
		case "from":
			if (value === "me") return item.author.kind === "person" && item.author.person === me;
			return item.author.name.toLowerCase() === value.slice(1);
		case "in":
			if (value === "me") return item.self === true;
			return value.startsWith("#") ? item.channel.toLowerCase() === value.slice(1) : agents.includes(value.slice(1));
		case "before":
			return item.day < value;
		case "after":
			return item.day > value;
		case "on":
			return item.day === value;
		case "env":
			return item.env === value;
		case "is":
			return item.author.kind === "agent";
		case "has":
			if (value === "link") return /https?:\/\/\S/i.test(item.text);
			if (value === "code") return item.text.includes("`");
			if (value === "file") return item.file === true;
			return item.threads.length > 0;
	}
}

/** Whether every term holds (a negated one does not). `me` is the searching person. */
export function matches(terms: readonly Term[], item: Searched, me: string): boolean {
	return terms.every((term) => holds(term, item, me) !== term.negated);
}
