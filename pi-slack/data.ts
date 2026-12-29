// What the pages read: the desk (agents and grants), channels, rosters and a place's tools.
import { type ChildRow, idOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useThing, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { markOf } from "@earendil-works/pi-roam/v1/web/sessions";
import { useMemo } from "react";
import { type AgentRow, type Grant, LogKind, MemberKind, OfficeKind, RosterKind } from "./contract.ts";
import { defaultRules, isTool, type Rule } from "./grants.ts";

export type Channel = { readonly id: WorkspaceId; readonly name: string; readonly seen: number };

const OFFICE_READ = ["agents", "grants", "pins"] as const;
const ROSTER_READ = ["roster"] as const;
const NO_AGENTS: readonly AgentRow[] = [];
const NO_GRANTS: readonly Grant[] = [];

/** The Pi-wide desk as the reader holds it at `workspace`. */
export function useOffice(workspace: WorkspaceId) {
	const list = useThings(workspace, { kind: OfficeKind });
	const row = list.kind === "ready" ? list.rows[0] : undefined;
	const hold = useThing(OfficeKind, workspace, row === undefined ? undefined : idOf(OfficeKind, row)!, OFFICE_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	// An archived agent's row stays stored: only those still listed are agents.
	const listed = useThings(workspace, { kind: MemberKind });
	const stored = held?.data.agents ?? NO_AGENTS;
	const agents = useMemo(() => {
		if (listed.kind !== "ready") return NO_AGENTS;
		const live = new Set<string>(listed.rows.map((each) => each.thing));
		return stored.filter((agent) => live.has(agent.id));
	}, [listed, stored]);
	const grants = held?.data.grants ?? NO_GRANTS;
	return { held, agents, grants };
}
export type Office = ReturnType<typeof useOffice>;

/** A channel's membership, and the reader's way to change it. */
export function useRoster(channel: WorkspaceId) {
	const list = useThings(channel, { kind: RosterKind });
	const row = list.kind === "ready" ? list.rows.find((each) => each.from === null) : undefined;
	const hold = useThing(RosterKind, channel, row === undefined ? undefined : idOf(RosterKind, row)!, ROSTER_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	return { held, roster: held?.data.roster };
}

export type Tool = {
	readonly thing: string;
	readonly name: string;
	readonly kind: string;
	/** The workspace it lives in. */
	readonly home: string;
};

/** The tools in effect in `workspace`: its own and those from above. */
export function useTools(workspace: WorkspaceId): readonly Tool[] {
	const list = useThings(workspace);
	return useMemo(
		() =>
			list.kind !== "ready"
				? []
				: list.rows
						.filter((row) => isTool(row) && !row.hidden)
						.map((row) => ({
							thing: row.thing,
							name: row.name,
							kind: row.kind,
							home: row.from ?? workspace,
						}))
						.sort((a, b) => a.name.localeCompare(b.name)),
		[list, workspace],
	);
}

export const rulesOf = (tool: Tool, grants: readonly Grant[], pi: string): readonly Rule[] =>
	grants.find((grant) => grant.thing === tool.thing)?.rules ?? defaultRules(tool.kind, tool.home, pi);

/** What each session of a channel is doing: `key` changes with every new answer or state. */
export type Activity = ReadonlyMap<
	string,
	{
		readonly working: boolean;
		readonly key: string;
		readonly run: string;
		readonly mark: string;
		readonly answeredAt: number;
	}
>;

const CHILDREN = ["children"] as const;

export function useActivity(channel: WorkspaceId): Activity {
	const place = useWorkspace(channel, CHILDREN);
	const rows: readonly ChildRow[] | undefined = place.kind === "ready" ? place.held.data.children.rows : undefined;
	return useMemo(
		() =>
			new Map(
				(rows ?? []).flatMap((row) => {
					if (row.presence.kind !== "present") return [];
					const mark = markOf(row.presence);
					const session = row.workspace.split("|").at(-1)!;
					const facts = row.presence.summary as { run?: string; answeredAt?: number } | undefined;
					const key = `${mark}:${facts?.run ?? ""}:${String(facts?.answeredAt ?? "")}`;
					const seen = {
						working: mark === "working",
						key,
						run: facts?.run ?? "",
						mark: String(mark),
						answeredAt: Number(facts?.answeredAt ?? 0),
					};
					return [[session, seen] as const];
				}),
			),
		[rows],
	);
}

const THREADS = ["threads"] as const;

/** What the server last read of a channel's threads. */
export function useSummaries(channel: WorkspaceId) {
	const list = useThings(channel, { kind: LogKind });
	const row = list.kind === "ready" ? list.rows.find((each) => each.from === null) : undefined;
	const hold = useThing(LogKind, channel, row === undefined ? undefined : idOf(LogKind, row)!, THREADS);
	return hold.kind === "ready" ? hold.held.data.threads : [];
}
