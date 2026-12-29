// What an agent's presets change: its own grants and nothing else. Pure.
import type { Mode, Rule } from "./grants.ts";
import { type Column, cellOf, type Scope, withMode } from "./matrix-model.ts";

export const PRESETS = ["readOnly", "reviewer", "full"] as const;
export type Preset = (typeof PRESETS)[number];

type Family = "coding" | "terminal" | "review" | "subagents";

const familyOf = (kind: string): Family | undefined =>
	kind === "pi.tools.coding"
		? "coding"
		: kind.startsWith("pi.terminals.")
			? "terminal"
			: kind.includes("review")
				? "review"
				: kind.startsWith("pi.subagents.")
					? "subagents"
					: undefined;

const WANTS: Record<Preset, Partial<Record<Family, Mode | "off">>> = {
	readOnly: { coding: "off", terminal: "off", review: "off", subagents: "off" },
	reviewer: { review: "allow", coding: "ask", terminal: "off" },
	full: { coding: "allow", terminal: "allow", review: "allow", subagents: "allow" },
};

export type Change = {
	readonly thing: string;
	readonly name: string;
	/** What the agent gets now, and after: a wider grant stays where the agent's own is dropped. */
	readonly from: Mode | "off";
	readonly to: Mode | "off";
	readonly rules: Rule[];
	readonly asks: Rule[];
};

type Tool = {
	readonly thing: string;
	readonly name: string;
	readonly kind: string;
	readonly local: string | null;
	readonly rules: readonly Rule[];
	readonly asks: readonly Rule[];
};

/** The writes `preset` makes to the agent's own column; tools already so are left out. */
export function changesOf(preset: Preset, tools: readonly Tool[], member: string, scope: Scope): Change[] {
	const column: Column = { kind: "agent", member, handle: "" };
	return tools.flatMap((tool) => {
		const family = familyOf(tool.kind);
		const want = family === undefined ? undefined : WANTS[preset][family];
		if (want === undefined || tool.local !== null) return [];
		const before = cellOf(tool.rules, tool.asks, column, scope, tool.local);
		// Nothing to write: already got, or nothing of its own to drop.
		if (want === "off" ? !before.direct : before.mode === want) return [];
		const after = withMode(tool.rules, tool.asks, column, scope, want);
		const to = cellOf(after.rules, after.asks, column, scope, tool.local).mode;
		return [{ thing: tool.thing, name: tool.name, from: before.mode, to, ...after }];
	});
}
