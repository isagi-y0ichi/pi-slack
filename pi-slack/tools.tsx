// The tools page and the pane's tools tab: what is read, and the saving of a press. A press shows at once and is taken
// back, with a line saying why, when the server refuses it.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useAction, useMessages, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import styles from "./app.module.css";
import { AgentPicker } from "./combobox.tsx";
import { type Channel, type Office, rulesOf, type Tool, useRoster, useTools } from "./data.ts";
import { askKey, type Rule } from "./grants.ts";
import { type GridTool, Matrix, PresetSelect, ToolList } from "./matrix.tsx";
import { columnsOf, type Scope } from "./matrix-model.ts";
import { messages } from "./messages.ts";
import { type Change, changesOf, type Preset } from "./presets.ts";

type Grants = { readonly rules: Rule[]; readonly asks: Rule[] };

const storedOf = (office: Office, thing: string) => office.grants.find((grant) => grant.thing === thing)?.rules;

/** Grants being saved, shown in place of the server's until the server says the same or refuses. */
function useSaving(office: Office) {
	const manage = office.held?.can.manage;
	const action = useAction(office.held);
	const [guesses, setGuesses] = useState<ReadonlyMap<string, Grants>>(new Map());
	const [error, setError] = useState<string>();
	// One write of a tool at a time, in the order pressed.
	const queue = useRef(new Map<string, Promise<unknown>>());
	const forget = (thing: string, next: Grants) =>
		setGuesses((now) => {
			if (now.get(thing) !== next) return now;
			const rest = new Map(now);
			rest.delete(thing);
			return rest;
		});
	useEffect(() => {
		setGuesses((now) => {
			const settled = [...now].filter(([thing, next]) => {
				const asks = storedOf(office, askKey(thing)) ?? [];
				return (
					JSON.stringify(storedOf(office, thing)) === JSON.stringify(next.rules) &&
					JSON.stringify(asks) === JSON.stringify(next.asks)
				);
			});
			if (settled.length === 0) return now;
			const rest = new Map(now);
			for (const [thing] of settled) rest.delete(thing);
			return rest;
		});
	}, [office]);
	const save =
		manage === undefined
			? undefined
			: (thing: string, next: Grants) => {
					setError(undefined);
					setGuesses((now) => new Map(now).set(thing, next));
					const write = async () => {
						const result = await action.overlap(async (ctx) => {
							// What asks first is written before the grant: a failure between them gives nothing away.
							const asks = storedOf(office, askKey(thing)) ?? [];
							if (JSON.stringify(asks) !== JSON.stringify(next.asks))
								await manage.setGrant({ thing: askKey(thing), rules: next.asks }, ctx);
							await manage.setGrant({ thing, rules: next.rules }, ctx);
						});
						if (result.kind === "failed") {
							setError(result.error);
							forget(thing, next);
						}
					};
					queue.current.set(thing, (queue.current.get(thing) ?? Promise.resolve()).then(write));
				};
	return { save, guesses, error };
}

function grid(
	tools: readonly Tool[],
	office: Office,
	pi: string,
	guesses: ReadonlyMap<string, Grants>,
	channels: readonly Channel[],
): GridTool[] {
	// A deleted channel or agent leaves its rules behind: they reach nobody, so the grid drops them.
	const lives = (rule: Rule) =>
		rule.level === "global" ||
		(rule.level === "agent"
			? office.agents.some((agent) => agent.id === rule.member)
			: channels.some((channel) => channel.id === rule.channel));
	return tools.map((tool) => ({
		thing: tool.thing,
		name: tool.name,
		kind: tool.kind,
		local: tool.home === pi ? null : tool.home,
		rules: guesses.get(tool.thing)?.rules ?? rulesOf(tool, office.grants, pi).filter(lives),
		asks: guesses.get(tool.thing)?.asks ?? (storedOf(office, askKey(tool.thing)) ?? []).filter(lives),
	}));
}

/** What a preset would change, to be confirmed before anything is written. */
function Confirm({
	handle,
	preset,
	changes,
	onDone,
	save,
}: {
	readonly handle: string;
	readonly preset: Preset;
	readonly changes: readonly Change[];
	readonly onDone: () => void;
	readonly save: (thing: string, next: Grants) => void;
}) {
	const { t } = useMessages(messages);
	const word = { off: t("modeOff"), ask: t("modeAsk"), allow: t("modeAllow") };
	return (
		<div aria-label={t("presetFor", handle)} className={styles.confirm} data-slack-confirm="" role="dialog">
			<strong>
				{t(preset)} · @{handle}
			</strong>
			{changes.length === 0 ? <p>{t("presetNothing")}</p> : null}
			<ul>
				{changes.map((change) => (
					<li data-slack-change={change.name} key={change.thing}>
						{change.name}: {word[change.from]} → {word[change.to]}
						{change.from === change.to ? ` ${t("presetKept")}` : ""}
					</li>
				))}
			</ul>
			{preset === "full" ? <p className={styles.warning}>⚠ {t("fullWarning")}</p> : null}
			<div className={styles.formEnd}>
				<button className={styles.link} onClick={onDone} type="button">
					{t("cancel")}
				</button>
				{changes.length === 0 ? null : (
					<button
						className={styles.primary}
						data-slack-apply=""
						onClick={() => {
							for (const change of changes) save(change.thing, { rules: change.rules, asks: change.asks });
							onDone();
						}}
						type="button"
					>
						{t("presetApply")}
					</button>
				)}
			</div>
		</div>
	);
}

/** The presets on an agent's profile. */
export function AgentPresets({
	agent,
	office,
	channels,
	pi,
}: Props & { readonly agent: { readonly id: string; readonly handle: string } }) {
	const tools = useTools(pi);
	const { save, guesses, error } = useSaving(office);
	const [preset, setPreset] = useState<Preset>();
	if (save === undefined) return null;
	return (
		<div data-slack-presets="">
			<PresetSelect handle={agent.handle} onPick={setPreset} />
			{error === undefined ? null : <p className={styles.gridError}>{error}</p>}
			{preset === undefined ? null : (
				<Confirm
					changes={changesOf(preset, grid(tools, office, pi, guesses, channels), agent.id, null)}
					handle={agent.handle}
					onDone={() => setPreset(undefined)}
					preset={preset}
					save={save}
				/>
			)}
		</div>
	);
}

type Props = {
	readonly office: Office;
	readonly channels: readonly Channel[];
	readonly pi: WorkspaceId;
};

const one = (tools: readonly Tool[], only: string | undefined) =>
	only === undefined ? tools : tools.filter((tool) => tool.thing === only);

/** The grid of one channel, which has its own tools and roster. */
function ChannelGrid({
	channel,
	office,
	channels,
	pi,
	chosen,
	word,
	list,
	only,
}: Props & {
	readonly only?: string;
	readonly channel: Channel;
	readonly chosen: readonly string[];
	readonly word: string;
	readonly list: boolean;
}) {
	const tools = one(useTools(channel.id), only);
	const { roster } = useRoster(channel.id);
	const { save, guesses, error } = useSaving(office);
	const scope: Scope = {
		id: channel.id,
		name: channel.name,
		members: roster?.members ?? [],
		admin: roster?.admin ?? null,
	};
	return (
		<Shown
			error={error}
			list={list}
			columns={columnsOf(scope, pick(office, chosen))}
			onRules={save}
			scope={scope}
			tools={filtered(grid(tools, office, pi, guesses, channels), word)}
		/>
	);
}

function AllGrid({
	office,
	channels,
	pi,
	chosen,
	word,
	list,
	only,
}: Props & {
	readonly only?: string;
	readonly chosen: readonly string[];
	readonly word: string;
	readonly list: boolean;
}) {
	const tools = one(useTools(pi), only);
	const { save, guesses, error } = useSaving(office);
	return (
		<Shown
			columns={columnsOf(null, pick(office, chosen))}
			error={error}
			list={list}
			onRules={save}
			scope={null}
			tools={filtered(grid(tools, office, pi, guesses, channels), word)}
		/>
	);
}

/** The agents picked as columns; none picked: all. */
const pick = (office: Office, chosen: readonly string[]) =>
	chosen.length === 0 ? office.agents : office.agents.filter((agent) => chosen.includes(agent.id));

const filtered = (tools: GridTool[], word: string) =>
	tools.filter((tool) => tool.name.toLowerCase().includes(word.trim().toLowerCase()));

function Shown({ list, error, ...grid }: Parameters<typeof Matrix>[0] & { list: boolean; error: string | undefined }) {
	const { t } = useMessages(messages);
	const [chosen, setChosen] = useState<{ readonly member: string; readonly preset: Preset }>();
	const column = grid.columns.find((each) => each.kind === "agent" && each.member === chosen?.member);
	return (
		<>
			{/* A line that is always there, so that a refusal moves nothing. */}
			<p className={styles.gridError} role="alert">
				{error ?? (grid.onRules === undefined ? t("toolsReadOnly") : "")}
			</p>
			{chosen === undefined || column?.kind !== "agent" || grid.onRules === undefined ? null : (
				<Confirm
					changes={changesOf(chosen.preset, grid.tools, chosen.member, grid.scope)}
					handle={column.handle}
					onDone={() => setChosen(undefined)}
					preset={chosen.preset}
					save={grid.onRules}
				/>
			)}
			{list ? (
				<ToolList {...grid} />
			) : (
				<Matrix {...grid} onPreset={grid.onRules && ((member, preset) => setChosen({ member, preset }))} />
			)}
		</>
	);
}

export function ToolsPage({ office, channels, pi }: Props) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const [place, setPlace] = useState("all");
	const [word, setWord] = useState("");
	const [chosen, setChosen] = useState<readonly string[]>([]);
	const channel = channels.find((each) => each.id === place);
	const shared = { office, channels, pi, chosen, word, list: narrow };
	return (
		<div className={styles.toolsPage} data-slack-tools="">
			<p className={styles.oneLine} title={t("toolsNote")}>
				{t("toolsNote")}
			</p>
			<div className={styles.toolbar}>
				<select
					aria-label={t("where")}
					className={styles.select}
					data-slack-scope=""
					onChange={(event) => setPlace(event.target.value)}
					value={channel?.id ?? "all"}
				>
					<option value="all">{t("allChannels")}</option>
					{channels.map((each) => (
						<option key={each.id} value={each.id}>
							#{each.name}
						</option>
					))}
				</select>
				<input
					aria-label={t("filterTools")}
					className={styles.filter}
					data-slack-filter=""
					onChange={(event) => setWord(event.target.value)}
					placeholder={t("filterTools")}
					value={word}
				/>
				<div className={styles.agentFilter}>
					<AgentPicker choices={office.agents} label={t("filterAgents")} onChange={setChosen} selected={chosen} />
				</div>
			</div>
			{channel === undefined ? (
				<AllGrid {...shared} />
			) : (
				<ChannelGrid {...shared} channel={channel} key={channel.id} />
			)}
		</div>
	);
}

/** One environment's grants: the same grid, its row alone, everywhere or in one channel. */
export function EnvGrants({ thing, office, channels, pi }: Props & { readonly thing: string }) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	// Opens where it is granted: a channel's grant does not show under "All channels".
	const [picked, setPlace] = useState<string>();
	const rules = storedOf(office, thing) ?? [];
	const granting = channels.find((each) => rules.some((rule) => "channel" in rule && rule.channel === each.id));
	const channel = channels.find((each) => each.id === (picked ?? granting?.id));
	const shared = { office, channels, pi, chosen: [], word: "", list: narrow, only: thing };
	return (
		<>
			<select
				aria-label={t("where")}
				className={styles.select}
				data-slack-env-scope=""
				onChange={(event) => setPlace(event.target.value)}
				value={channel?.id ?? "all"}
			>
				<option value="all">{t("allChannels")}</option>
				{channels.map((each) => (
					<option key={each.id} value={each.id}>
						#{each.name}
					</option>
				))}
			</select>
			{channel === undefined ? (
				<AllGrid {...shared} />
			) : (
				<ChannelGrid {...shared} channel={channel} key={channel.id} />
			)}
		</>
	);
}

/** A channel's tools tab: the same rows, one tool at a time. */
export function ChannelTools({ channel, ...props }: Props & { readonly channel: Channel }) {
	return <ChannelGrid {...props} channel={channel} chosen={[]} list word="" />;
}

/** A direct message's tools tab. */
export function AgentTools({ agent, ...props }: Props & { readonly agent: string }) {
	return <AllGrid {...props} chosen={[agent]} list word="" />;
}
