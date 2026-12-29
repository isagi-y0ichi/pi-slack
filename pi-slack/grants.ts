// Who a tool reaches. Pure: the server enforces with it and the pages show with it.

/** One grant of a tool: everyone, one channel's admin, one channel's members, or one agent wherever it is. */
export type Mode = "allow" | "ask";

/** The most specific first: an agent's own grant wins over its channel's, and a channel's over everyone's. */
export const SPECIFIC = ["agent", "admin", "channel", "global"] as const;

export type Rule =
	| { readonly level: "global" }
	| { readonly level: "admin"; readonly channel: string }
	| { readonly level: "channel"; readonly channel: string }
	| { readonly level: "agent"; readonly member: string };

export type Level = Rule["level"];

/** An agent somewhere: `channel: null` is a direct message. */
export type Who = {
	readonly channel: string | null;
	readonly member: string;
	readonly isMember: boolean;
	readonly isAdmin: boolean;
};

/** The environments plugin's kind, by name: it need not be installed. */
export const ENVIRONMENT = "isagi.environments.environment";

/** Kinds that give agents tools (or servers from a file) and so can be granted. */
export function isTool(row: { readonly kind: string; readonly implements: string }): boolean {
	return (
		row.implements === "pi.harness.agent-tools" ||
		["pi.mcp.server", "pi.mcp.files", "pi.prompt.skills", ENVIRONMENT].includes(row.kind)
	);
}

/**
 * The kinds of Pi's own whose tools everyone has until a person says otherwise: they stay inside a session and what a
 * person wrote for it. Every other kind reaches nobody until granted, a plugin's that this list has never heard of too.
 * Left out on purpose: the ones that act on this device, on Pi itself or through programs and services of the owner's
 * (coding, terminals, control, ports, MCP, project tools, which comment on a folder channels may share), agent to
 * agent (a member could ask the admin, and delegation would not stop), model tools (money and files) and environments.
 */
const FOR_EVERYONE: ReadonlySet<string> = new Set([
	"pi.context.tools",
	"pi.docs.tools",
	"pi.harness.codemode",
	"pi.harness.places",
	"pi.prompt.skills",
	"pi.subagents.tools",
]);

/** The grants of a tool nobody set: of a known kind, everyone's when it lives in Pi, else its channel's members'. */
export function defaultRules(kind: string, from: string, pi: string): readonly Rule[] {
	if (!FOR_EVERYONE.has(kind)) return [];
	return from === pi ? [{ level: "global" }] : [{ level: "channel", channel: from }];
}

const gives = (rule: Rule, who: Who): boolean => {
	switch (rule.level) {
		case "global":
			return true;
		case "agent":
			return rule.member === who.member;
		case "channel":
			return rule.channel === who.channel && who.isMember;
		case "admin":
			return rule.channel === who.channel && who.isMember && who.isAdmin;
	}
};

/** The most specific level `who` gets a tool with these rules from, or `null`: not at all. */
export function granted(rules: readonly Rule[], who: Who): Level | null {
	return SPECIFIC.find((level) => rules.some((rule) => rule.level === level && gives(rule, who))) ?? null;
}

/** Where the rules that ask first are kept: beside the tool's grant, under this key. */
export const askKey = (thing: string) => `ask:${thing}`;

export const sameRule = (a: Rule, b: Rule) =>
	a.level === b.level &&
	(a.level === "global" ||
		(a.level === "agent" ? a.member === (b as typeof a).member : a.channel === (b as typeof a).channel));

/** How `who` may use the tool: the most specific grant decides, whether it asks first or not. */
export function modeOf(rules: readonly Rule[], asks: readonly Rule[], who: Who): Mode | null {
	const level = granted(rules, who);
	if (level === null) return null;
	const winner = rules.find((rule) => rule.level === level && gives(rule, who))!;
	return asks.some((rule) => sameRule(rule, winner)) ? "ask" : "allow";
}
