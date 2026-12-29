// A call's arguments as a person is shown them: nothing hidden stays invisible. Pure.

/** Control, format (zero-width, direction overrides), separators and odd spaces, written as their code. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u115f\u1160\u3164\uffa0]/gu;

export const visible = (text: string) =>
	text.replace(HIDDEN, (char) =>
		char === "\n" ? char : `\\u{${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}}`,
	);

/** One part of a call as its card shows it. */
export type Part =
	/** A named value on one row. */
	| { readonly kind: "row"; readonly name: string; readonly value: string }
	/** Text of several lines; `prompt`: a command line. */
	| { readonly kind: "code"; readonly name: string; readonly text: string; readonly prompt: boolean }
	/** Text replaced by other text. */
	| { readonly kind: "change"; readonly before: string; readonly after: string };

/** What a call does, for its title. */
export type Act = "command" | "edit" | "write" | "read" | "terminal" | "other";

export type Call = { readonly act: Act; readonly parts: readonly Part[]; readonly hidden: number };

const ACTS: Record<string, Act> = { bash: "command", edit: "edit", write: "write", read: "read" };

export const actOf = (tool: string): Act =>
	Object.hasOwn(ACTS, tool) ? ACTS[tool]! : tool.startsWith("pi__terminals__tools__") ? "terminal" : "other";

const WANTS: Record<Act, string | undefined> = {
	command: "run a command",
	edit: "edit a file",
	write: "write a file",
	read: "read a file",
	terminal: "use a terminal",
	other: undefined,
};

/** What a call of `tool` wants to do, as the card titles say it (in English: a request's text is stored). */
export const wantsOf = (tool: string): string => WANTS[actOf(tool)] ?? `run ${tool}`;

/**
 * A call as parts. Every argument is in one: a name this doesn't know becomes a row, and arguments that aren't an
 * object are shown as they came.
 */
export function describeCall(tool: string, sent: string): Call {
	const act = actOf(tool);
	let value: unknown;
	try {
		value = JSON.parse(sent);
	} catch {
		value = undefined;
	}
	if (value === null || typeof value !== "object" || Array.isArray(value))
		return { act, parts: [{ kind: "code", name: "", text: sent, prompt: false }], hidden: hiddenIn(sent) };
	const parts = Object.entries(value).flatMap(([name, given]) => partsOf(act, name, given));
	// A command or a changed text comes after the rows that say where.
	const rows = parts.filter((part) => part.kind === "row");
	return {
		act,
		parts: [...rows, ...parts.filter((part) => part.kind !== "row")],
		hidden: hiddenIn(...strings(value)),
	};
}

function partsOf(act: Act, name: string, value: unknown): Part[] {
	if (act === "edit" && name === "edits" && Array.isArray(value) && value.length > 0 && value.every(isEdit))
		return value.map((each) => ({ kind: "change", before: each.oldText, after: each.newText }));
	if (typeof value === "string") {
		const prompt = name === "command" && (act === "command" || act === "terminal");
		return prompt || (act === "write" && name === "content") || value.includes("\n")
			? [{ kind: "code", name: prompt ? "" : name, text: value, prompt }]
			: [{ kind: "row", name, value }];
	}
	return [{ kind: "row", name, value: JSON.stringify(value) }];
}

/** An edit of exactly the two texts: one with anything more is shown whole, as it came. */
const isEdit = (value: unknown): value is { oldText: string; newText: string } =>
	typeof value === "object" &&
	value !== null &&
	Object.keys(value).length === 2 &&
	typeof (value as { oldText?: unknown }).oldText === "string" &&
	typeof (value as { newText?: unknown }).newText === "string";

const strings = (value: unknown): string[] =>
	typeof value === "string"
		? [value]
		: value !== null && typeof value === "object"
			? Object.entries(value).flatMap(([name, each]) => [name, ...strings(each)])
			: [];

/** Text cut where a hidden character stands, each of them as its code; a tab in code is no secret. */
export function marked(text: string): readonly { readonly text: string; readonly hidden: boolean }[] {
	const out: { text: string; hidden: boolean }[] = [];
	let from = 0;
	for (const match of text.matchAll(HIDDEN)) {
		if (match[0] === "\n" || match[0] === "\t") continue;
		if (match.index > from) out.push({ text: text.slice(from, match.index), hidden: false });
		out.push({ text: visible(match[0]), hidden: true });
		from = match.index + match[0].length;
	}
	if (from < text.length) out.push({ text: text.slice(from), hidden: false });
	return out;
}

const hiddenIn = (...texts: readonly string[]) =>
	texts.reduce((sum, text) => sum + marked(text).filter((each) => each.hidden).length, 0);
