// The tools grid's rules. Pure: what a cell shows and what pressing it writes.
import type { Mode, Rule } from "./grants.ts";

export type Column =
	| { readonly kind: "everyone" }
	| { readonly kind: "channel" }
	| { readonly kind: "admin" }
	| { readonly kind: "agent"; readonly member: string; readonly handle: string };

/** The scope the grid is read in: one channel, or all of them (`null`). */
export type Scope = {
	readonly id: string;
	readonly name: string;
	readonly members: readonly string[];
	readonly admin: string | null;
} | null;

export type Cell = {
	/** The column's own grant. */
	readonly direct: boolean;
	/** The most specific other grant that gives it here. */
	readonly from: "everyone" | "channel" | "admin" | null;
	/** Whether the column cannot be granted this tool at all. */
	readonly closed: boolean;
	/** What it gets: the most specific grant wins. */
	readonly mode: Mode | "off";
};

export const columnKey = (column: Column) => (column.kind === "agent" ? `agent:${column.member}` : column.kind);

/** The columns of a scope; a channel's own two only where a channel is read. */
export function columnsOf(scope: Scope, agents: readonly { readonly id: string; readonly handle: string }[]): Column[] {
	const shown = scope === null ? agents : agents.filter((agent) => scope.members.includes(agent.id));
	return [
		{ kind: "everyone" },
		...(scope === null ? [] : [{ kind: "channel" } as const, { kind: "admin" } as const]),
		...shown.map((agent) => ({ kind: "agent" as const, member: agent.id, handle: agent.handle })),
	];
}

function ruleOf(column: Column, scope: Scope): Rule {
	if (column.kind === "everyone") return { level: "global" };
	if (column.kind === "agent") return { level: "agent", member: column.member };
	return { level: column.kind, channel: scope!.id };
}

const same = (a: Rule, b: Rule) =>
	a.level === b.level &&
	(a.level === "global" ||
		(a.level === "agent" ? a.member === (b as typeof a).member : a.channel === (b as typeof a).channel));

/**
 * `local`: the channel the tool lives in, `null` for a Pi-wide one. A channel's own tool is granted only within it.
 * `asks`: the grants among `rules` that ask a person first.
 */
export function cellOf(
	rules: readonly Rule[],
	asks: readonly Rule[],
	column: Column,
	scope: Scope,
	local: string | null,
): Cell {
	const has = (rule: Rule) => rules.some((each) => same(each, rule));
	const closed = local !== null && (column.kind === "everyone" || column.kind === "agent");
	const direct = !closed && has(ruleOf(column, scope));
	const everyone = column.kind !== "everyone" && has({ level: "global" });
	const channel =
		scope !== null &&
		(column.kind === "admin" || (column.kind === "agent" && scope.members.includes(column.member))) &&
		has({ level: "channel", channel: scope.id });
	const admin =
		scope !== null &&
		column.kind === "agent" &&
		scope.admin === column.member &&
		has({ level: "admin", channel: scope.id });
	const from = admin ? "admin" : channel ? "channel" : everyone ? "everyone" : null;
	const wider: Rule | undefined =
		from === null ? undefined : from === "everyone" ? { level: "global" } : { level: from, channel: scope!.id };
	const wins = direct ? ruleOf(column, scope) : wider;
	const mode = wins === undefined || closed ? "off" : asks.some((each) => same(each, wins)) ? "ask" : "allow";
	return { direct, closed, from, mode };
}

/** The column's own grant set to `mode`; `"off"` drops it. */
export function withMode(
	rules: readonly Rule[],
	asks: readonly Rule[],
	column: Column,
	scope: Scope,
	mode: Mode | "off",
): { rules: Rule[]; asks: Rule[] } {
	const rule = ruleOf(column, scope);
	const others = (list: readonly Rule[]) => list.filter((each) => !same(each, rule));
	const held = rules.some((each) => same(each, rule));
	return {
		rules: mode === "off" ? others(rules) : held ? [...rules] : [...rules, rule],
		asks: mode === "ask" ? [...others(asks), rule] : others(asks),
	};
}

/**
 * The grants after pressing a cell, or `null`: it cannot be pressed. Where a tool can ask first: off, ask first,
 * allowed, off; over a wider grant the column's own says the other of the two, then goes again.
 */
export function toggled(
	rules: readonly Rule[],
	asks: readonly Rule[],
	column: Column,
	scope: Scope,
	local: string | null,
	askable: boolean,
): { rules: Rule[]; asks: Rule[] } | null {
	const cell = cellOf(rules, asks, column, scope, local);
	if (cell.closed || (!askable && !cell.direct && cell.from !== null)) return null;
	let next: Mode | "off";
	if (!askable) next = cell.direct ? "off" : "allow";
	else if (cell.from !== null) {
		const without = withMode(rules, asks, column, scope, "off");
		const inherited = cellOf(without.rules, without.asks, column, scope, local).mode;
		next = cell.direct ? "off" : inherited === "ask" ? "allow" : "ask";
	} else next = !cell.direct ? "ask" : cell.mode === "ask" ? "allow" : "off";
	return withMode(rules, asks, column, scope, next);
}

export type Group = "tools" | "mcp" | "skills";

export const groupOf = (kind: string): Group =>
	kind.startsWith("pi.mcp.") ? "mcp" : kind === "pi.prompt.skills" ? "skills" : "tools";

/** Tools that run commands or code on the device, which get around every grant: plugins run as Pi itself. */
export const runsCommands = (kind: string) =>
	kind === "pi.tools.coding" || kind === "pi.control.tools" || kind.startsWith("pi.terminals.");
