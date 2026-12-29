// The agent registry and one agent's profile.
import { Button, Input } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AddThing, useMessages, useThing } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import styles from "./app.module.css";
import { Avatar } from "./avatar-view.tsx";
import { type AgentRow, MemberKind, type Roster } from "./contract.ts";
import { type Channel, type Office, useRoster } from "./data.ts";
import { MemberSettings } from "./member-forms.tsx";
import { messages } from "./messages.ts";
import { type AddStarter, Starters } from "./start.tsx";
import { AgentPresets, AgentTools } from "./tools.tsx";

/** Which of the channels the agent is in, each found by its roster. */
export function useChannelsOf(channels: readonly Channel[]) {
	const [rosters, setRosters] = useState<Record<string, Roster>>({});
	const probes = channels.map((channel) => (
		<Probe
			channel={channel.id}
			key={channel.id}
			onRoster={(roster) => setRosters((now) => ({ ...now, [channel.id]: roster }))}
		/>
	));
	const of = (agent: string) =>
		channels.filter((channel) => (rosters[channel.id]?.members as readonly string[] | undefined)?.includes(agent));
	/** Whether every channel's roster has been read. */
	const read = channels.every((channel) => rosters[channel.id] !== undefined);
	const staffed = channels.some((channel) => {
		const roster = rosters[channel.id];
		return roster !== undefined && roster.members.length > 0 && roster.admin !== null;
	});
	const adminOf = (channel: string) => rosters[channel]?.admin ?? null;
	return { probes, of, read, staffed, adminOf };
}

function Probe({ channel, onRoster }: { readonly channel: WorkspaceId; readonly onRoster: (roster: Roster) => void }) {
	const { roster } = useRoster(channel);
	const [seen, setSeen] = useState<string>();
	const now = roster === undefined ? undefined : `${roster.members.join(",")}:${roster.admin}`;
	// Told once per change, while rendering.
	if (now !== undefined && now !== seen) {
		setSeen(now);
		queueMicrotask(() => onRoster(roster!));
	}
	return null;
}

export function Registry({
	office,
	channels,
	pi,
	onOpen,
	onAdd,
}: {
	readonly onAdd: AddStarter | undefined;
	readonly office: Office;
	readonly channels: readonly Channel[];
	readonly pi: WorkspaceId;
	readonly onOpen: (member: string) => void;
}) {
	const { t } = useMessages(messages);
	const [search, setSearch] = useState("");
	const [adding, setAdding] = useState(false);
	const { probes, of } = useChannelsOf(channels);
	const word = search.trim().replace(/^@/, "").toLowerCase();
	const rows = office.agents.filter((agent) => `${agent.handle} ${agent.role}`.toLowerCase().includes(word));
	return (
		<div className={styles.page} data-slack-registry="">
			{probes}
			<div className={styles.toolbar}>
				<Input
					aria-label={t("searchAgents")}
					onValueChange={setSearch}
					placeholder={t("searchAgents")}
					value={search}
				/>
				<Button onClick={() => setAdding(true)}>{t("newAgent")}</Button>
			</div>
			{rows.length === 0 ? <p className={styles.empty}>{t("noAgents")}</p> : null}
			{search === "" ? <Starters office={office} onAdd={onAdd} pi={pi} /> : null}
			{rows.map((agent) => (
				<button
					className={styles.listRow}
					data-slack-agent={agent.handle}
					key={agent.id}
					onClick={() => onOpen(agent.id)}
					type="button"
				>
					<Avatar handle={agent.handle} />
					<span className={styles.handle}>@{agent.handle}</span>
					<span className={styles.aside}>{agent.role}</span>
					<span className={styles.count}>{t("channelCount", of(agent.id).length)}</span>
				</button>
			))}
			{adding ? (
				<AddThing
					kind={MemberKind}
					onAdded={() => setAdding(false)}
					onClose={() => setAdding(false)}
					start={{ kind: MemberKind.name }}
					workspace={pi}
				/>
			) : null}
		</div>
	);
}

const MEMBER_READ = ["handle"] as const;

type Settings = Parameters<typeof MemberSettings>[0];

function EditForm({ pi, agent }: { readonly pi: WorkspaceId; readonly agent: AgentRow }) {
	const hold = useThing(MemberKind, pi, agent.id, MEMBER_READ);
	const props = { held: hold.kind === "ready" ? hold.held : undefined, readOnly: false };
	return props.held === undefined ? null : <MemberSettings {...(props as never as Settings)} />;
}

export function Profile({
	agent,
	office,
	channels,
	pi,
	onMessage,
	onChannel,
}: {
	readonly agent: AgentRow;
	readonly office: Office;
	readonly channels: readonly Channel[];
	readonly pi: WorkspaceId;
	readonly onMessage: (() => void) | undefined;
	readonly onChannel: (channel: Channel) => void;
}) {
	const { t } = useMessages(messages);
	const { probes, of } = useChannelsOf(channels);
	const [editing, setEditing] = useState(false);
	const list = (items: readonly string[]) =>
		items.length === 0 ? (
			<p className={styles.value}>{t("noneValue")}</p>
		) : (
			items.map((item) => (
				<p className={styles.value} key={item}>
					{item}
				</p>
			))
		);
	const inside = of(agent.id);
	return (
		<div className={styles.page} data-slack-profile={agent.handle}>
			{probes}
			<div className={styles.profileHead}>
				<Avatar handle={agent.handle} large />
				<div>
					<h2 className={styles.profileName}>@{agent.handle}</h2>
					<p className={styles.note}>{agent.role}</p>
				</div>
				<span className={styles.spacer} />
				<Button hierarchy="secondary" onClick={() => setEditing((now) => !now)}>
					{editing ? t("done") : t("edit")}
				</Button>
				{onMessage === undefined ? null : <Button onClick={onMessage}>{t("openDm")}</Button>}
			</div>
			{editing ? (
				<EditForm agent={agent} pi={pi} />
			) : (
				<>
					<h3 className={styles.heading}>{t("instructions")}</h3>
					<p className={styles.value}>{agent.instructions === "" ? t("noneValue") : agent.instructions}</p>
					<h3 className={styles.heading}>{t("skills")}</h3>
					{list(agent.skills)}
					<p className={styles.note}>{t("skillsGuidance")}</p>
					<h3 className={styles.heading}>{t("files")}</h3>
					{list(agent.files)}
					<p className={styles.note}>{t("filesGuidance")}</p>
					<h3 className={styles.heading}>
						{t("tools")} · {t("inDm")}
					</h3>
					<AgentPresets agent={agent} channels={channels} office={office} pi={pi} />
					<div className={styles.profileTools}>
						<AgentTools agent={agent.id} channels={channels} office={office} pi={pi} />
					</div>
					<h3 className={styles.heading}>{t("inChannels")}</h3>
					{inside.length === 0 ? <p className={styles.value}>{t("noneValue")}</p> : null}
					{inside.map((channel) => (
						<button className={styles.listRow} key={channel.id} onClick={() => onChannel(channel)} type="button">
							#{channel.name}
						</button>
					))}
				</>
			)}
		</div>
	);
}
