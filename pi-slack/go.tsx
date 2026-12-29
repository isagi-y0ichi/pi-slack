// Pi Slack in Roam's own command menu (⌘K): its pages as commands from any app, and its channels and agents found by
// name, each only where the reader may go.
import { type FacetSelf, type JsonValue, obj, PI_WORKSPACE, str, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { defineMentionType, rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import {
	command,
	ForumIcon,
	GroupIcon,
	InboxIcon,
	InfoIcon,
	pageHold,
	useCommand,
	useLinks,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { mentionType, type SourceProps } from "@earendil-works/pi-roam/v1/web/mentions";
import { useEffect } from "react";
import { Channel, SlackApp } from "./contract.ts";
import { useOffice } from "./data.ts";
import { messages } from "./messages.ts";
import { slackPlugin } from "./plugin.ts";
import { pieceOf, type SlackRoute } from "./route.ts";

type ChannelSubject = { readonly workspace: WorkspaceId };
type AgentSubject = { readonly pi: WorkspaceId; readonly member: string };

const ChannelMention = defineMentionType(slackPlugin.id("channel"), obj({ workspace: WorkspaceId }));
const AgentMention = defineMentionType(slackPlugin.id("agent-dm"), obj({ pi: WorkspaceId, member: str() }));

const PAGES = [
	{ page: "notes", title: "notesTitle", icon: ForumIcon },
	{ page: "inbox", title: "goInbox", icon: InboxIcon },
	{ page: "tools", title: "tools", icon: InfoIcon },
	{ page: "agents", title: "agents", icon: GroupIcon },
] as const;

const COMMANDS = PAGES.map(({ page, title, icon }) => ({
	page,
	command: {
		id: slackPlugin.id(`go-${page}`),
		title: messages.message(title),
		searchTerms: [messages.message("app")],
		icon,
	},
}));

/** Lowest score listed: a word, a prefix or a substring, never letters merely in order. */
const MATCH = 50;

/** The sources answer only the command menu: a composer's `@` list gets nothing from them. */
function useReport<S extends JsonValue>(
	{ query, purpose, report }: SourceProps<S>,
	found: readonly { readonly key: string; readonly label: string; readonly subject: S }[] | undefined,
) {
	useEffect(() => {
		if (purpose !== "open") return report({ query, items: [], done: true });
		const items = (found ?? [])
			.map((each) => ({ ...each, score: rankLabel(query, each.label) }))
			.filter((each) => each.score >= MATCH);
		report({ query, items, done: found !== undefined });
	}, [query, purpose, report, found]);
}

const CHILDREN = ["children"] as const;

function ChannelSource(props: SourceProps<ChannelSubject>) {
	const pi = useWorkspace(PI_WORKSPACE, CHILDREN);
	const rows = pi.kind === "ready" ? pi.held.data.children.rows : undefined;
	useReport(
		props,
		rows
			?.filter((row) => row.kind === Channel.name)
			.map((row) => ({ key: row.workspace, label: `#${row.name}`, subject: { workspace: row.workspace } })),
	);
	return null;
}

const INFO = ["info"] as const;

/** The office of the Pi, once it can be asked for. */
function usePiOffice() {
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const id = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	return { pi: id, ready: pi.kind === "ready" };
}

function Agents({ pi, ...props }: SourceProps<AgentSubject> & { readonly pi: WorkspaceId }) {
	const office = useOffice(pi);
	// Opening a direct message is what a pick does: only for who may.
	const may = office.held?.can.use !== undefined;
	useReport(
		props,
		office.held === undefined
			? undefined
			: may
				? office.agents.map((agent) => ({
						key: agent.id,
						label: `@${agent.handle}`,
						subject: { pi, member: agent.id as string },
					}))
				: [],
	);
	return null;
}

function AgentSource(props: SourceProps<AgentSubject>) {
	const { pi } = usePiOffice();
	return pi === undefined ? null : <Agents {...props} pi={pi} />;
}

function Held({ pi }: { readonly pi: WorkspaceId }) {
	const office = useOffice(pi);
	const links = useLinks();
	const go = (page: SlackRoute["page"]) => () =>
		links.open({ kind: "workspace", workspace: pi }, { kind: "app", app: SlackApp, piece: [page] });
	const [notes, inbox, tools, agents] = COMMANDS;
	const read = office.held?.can.read !== undefined;
	useCommand(notes!.command, office.held?.can.keep === undefined ? undefined : go("notes"));
	useCommand(inbox!.command, read ? go("inbox") : undefined);
	useCommand(tools!.command, read ? go("tools") : undefined);
	useCommand(agents!.command, read ? go("agents") : undefined);
	return null;
}

function SlackCommands() {
	const { pi } = usePiOffice();
	return pi === undefined ? null : <Held pi={pi} />;
}

export function goPage(self: FacetSelf): void {
	for (const each of COMMANDS) command(self, each.command);
	pageHold(self, SlackCommands);
	mentionType(self, ChannelMention, {
		title: messages.message("channels"),
		icon: ForumIcon,
		source: ChannelSource,
		open: ({ workspace }) => ({ kind: "target", target: { kind: "workspace", workspace } }),
	});
	mentionType(self, AgentMention, {
		title: messages.message("agents"),
		icon: GroupIcon,
		source: AgentSource,
		open: ({ pi, member }) => ({
			kind: "target",
			target: { kind: "workspace", workspace: pi },
			to: { kind: "app", app: SlackApp, piece: pieceOf({ page: "dm", member }) },
		}),
	});
}
