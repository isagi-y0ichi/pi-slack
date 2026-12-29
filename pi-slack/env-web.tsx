// Environments on Pi Slack's pages: the chip, the two pickers and the Environments page. Names and states only; the
// plugin that holds them draws their settings and the approval card.
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, ThingPart, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import styles from "./app.module.css";
import type { Channel, Office } from "./data.ts";
import { granted, type Rule } from "./grants.ts";
import { messages } from "./messages.ts";
import { EnvGrants } from "./tools.tsx";

export type Env = {
	readonly id: string;
	readonly name: string;
	readonly colour: string;
	readonly production: boolean;
	readonly enabled: boolean;
	readonly source: string;
	readonly validUntil: number;
	readonly error: string;
};

type Known = {
	readonly installed: boolean;
	readonly list: readonly Env[];
	/** The environment of a message or thread; `undefined`: none. */
	of(key: string): string | undefined;
	refresh(): void;
	readonly office: Office | undefined;
};

const NONE: Known = { installed: false, list: [], of: () => undefined, refresh: () => {}, office: undefined };
export const Environments = createContext<Known>(NONE);
export const useEnvironments = () => useContext(Environments);

const TONES: Record<string, string> = {
	blue: "#5b8def",
	green: "#4caf7d",
	amber: "#d9a13b",
	red: "#e0604c",
	violet: "#9b7ede",
};
const tone = (env: Env | undefined) => ({ "--env": TONES[env?.colour ?? ""] ?? TONES.blue }) as React.CSSProperties;

export function useKnownEnvironments(office: Office): Known {
	const read = office.held?.can.read;
	const action = useAction(office.held);
	const [found, setFound] = useState<{ installed: boolean; list: readonly Env[] }>({ installed: false, list: [] });
	const refresh = useCallback(() => {
		if (read === undefined) return;
		action.overlap(async (ctx) => {
			const next = await read.environments({}, ctx);
			setFound((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
		});
	}, [read, action.overlap]);
	useEffect(() => {
		refresh();
		const timer = setInterval(refresh, 5000);
		return () => clearInterval(timer);
	}, [refresh]);
	const pins = office.held?.data.pins;
	const of = useCallback((key: string) => pins?.find((each) => each.key === key)?.environment, [pins]);
	return { ...found, of, refresh, office };
}

/** The environment of a message or thread: its name, and for production an icon and the word. */
export function EnvChip({ of }: { readonly of: string }) {
	const { t } = useMessages(messages);
	const known = useEnvironments();
	const id = known.of(of);
	if (id === undefined) return null;
	const env = known.list.find((each) => each.id === id);
	return (
		<span
			className={styles.envChip}
			data-production={env?.production === true ? "" : undefined}
			data-slack-env={env?.name ?? ""}
			style={tone(env)}
		>
			<span aria-hidden="true">{env?.production === true ? "⚠" : "●"}</span>
			{env?.name ?? t("envRemoved")}
			{env?.production === true ? <strong>{t("production")}</strong> : null}
		</span>
	);
}

const rulesFor = (office: Office | undefined, id: string): readonly Rule[] =>
	office?.grants.find((grant) => grant.thing === id)?.rules ?? [];

/** The environments some agent of `members` in `channel` (`null`: a direct message) is granted. */
export function allowedIn(
	known: Known,
	channel: string | null,
	members: readonly string[],
	admin: string | null,
): readonly Env[] {
	return known.list.filter(
		(env) =>
			env.enabled &&
			members.some(
				(member) =>
					granted(rulesFor(known.office, env.id), {
						channel,
						member,
						isMember: true,
						isAdmin: member === admin,
					}) !== null,
			),
	);
}

/** A select drawn as a chip: the words say production, not the colour alone. */
export function EnvSelect({
	value,
	choices,
	onChange,
	disabled,
}: {
	readonly value: string;
	readonly choices: readonly Env[];
	readonly onChange: (id: string) => void;
	readonly disabled?: boolean;
}) {
	const { t } = useMessages(messages);
	const known = useEnvironments();
	if (!known.installed) return null;
	const env = known.list.find((each) => each.id === value);
	const listed = env === undefined || choices.some((each) => each.id === value) ? choices : [...choices, env];
	return (
		<span
			className={styles.envPicker}
			data-picked={value === "" ? undefined : ""}
			data-production={env?.production === true ? "" : undefined}
			style={tone(env)}
		>
			<span aria-hidden="true">{env === undefined ? "○" : env.production ? "⚠" : "●"}</span>
			<select
				aria-label={t("environment")}
				data-slack-env-picker=""
				disabled={disabled}
				onChange={(event) => onChange(event.target.value)}
				value={env === undefined ? "" : value}
			>
				<option value="">{t("noEnvironment")}</option>
				{listed.map((each) => (
					<option key={each.id} value={each.id}>
						{each.production ? `${each.name} · ${t("production")}` : each.name}
					</option>
				))}
			</select>
		</span>
	);
}

const remembered = (channel: string) => `isagi.slack.env.${channel}`;

/** A composer's pick: remembered per channel, never when it is production. */
export function useComposerEnvironment(channel: string, choices: readonly Env[]) {
	const [value, setValue] = useState(() => {
		try {
			return localStorage.getItem(remembered(channel)) ?? "";
		} catch {
			return "";
		}
	});
	// Whether this visit's person picked it: one remembered that has become production since is not picked for them.
	const [picked, setPicked] = useState(false);
	const found = choices.find((each) => each.id === value);
	const env = found?.production === true && !picked ? undefined : found;
	const pick = (id: string) => {
		setPicked(true);
		setValue(id);
		const next = choices.find((each) => each.id === id);
		try {
			if (next === undefined || next.production) localStorage.removeItem(remembered(channel));
			else localStorage.setItem(remembered(channel), id);
		} catch {
			// Not remembered, then.
		}
	};
	return {
		env,
		pick,
		/** After a send: production is picked again each time. */
		sent: () => {
			if (env?.production !== true) return;
			setPicked(false);
			setValue("");
		},
	};
}

/** Changes what a running thread or direct message uses. */
export function ThreadEnvironment({
	session,
	member,
	channel,
	admin,
}: {
	readonly session: SessionId;
	readonly member: string;
	readonly channel: { readonly id: string; readonly name: string } | null;
	readonly admin: string | null;
}) {
	const known = useEnvironments();
	const manage = known.office?.held?.can.use;
	const action = useAction(known.office?.held);
	if (!known.installed) return null;
	return (
		<span className={styles.threadEnv}>
			<EnvSelect
				choices={allowedIn(known, channel?.id ?? null, [member], admin)}
				disabled={manage === undefined || action.pending}
				onChange={(environment) =>
					action.run(async (ctx) => {
						await manage?.setEnvironment({ session, environment, channel: channel?.name ?? "" }, ctx);
						known.refresh();
					})
				}
				value={known.of(session) ?? ""}
			/>
			<ErrorLine text={action.error} />
		</span>
	);
}

const usedBy = (office: Office, id: string, channels: readonly Channel[]) => {
	const rules = rulesFor(office, id);
	if (rules.some((rule) => rule.level === "global" || rule.level === "agent")) return channels.length;
	return channels.filter((channel) => rules.some((rule) => "channel" in rule && rule.channel === channel.id)).length;
};

export function EnvironmentsPage({
	office,
	channels,
	pi,
	onAdd,
}: {
	readonly office: Office;
	readonly channels: readonly Channel[];
	readonly pi: WorkspaceId;
	/** Makes an environment at Pi; `undefined`: the reader may not. */
	readonly onAdd: ((name: string, done: (id: string) => void) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const known = useEnvironments();
	const [open, setOpen] = useState<string>();
	const [name, setName] = useState("");
	const env = known.list.find((each) => each.id === open);
	if (open !== undefined)
		return (
			<div className={styles.envPage} data-slack-environment={env?.name ?? ""}>
				<button className={styles.link} onClick={() => setOpen(undefined)} type="button">
					← {t("environments")}
				</button>
				<h2 className={styles.envTitle}>
					{env?.name ?? "…"}
					{env?.production === true ? <span className={styles.envBadge}>⚠ {t("production")}</span> : null}
				</h2>
				<div className={styles.envColumn}>
					<h3>{t("envWho")}</h3>
					<p className={styles.note}>{t("envWhoNote")}</p>
				</div>
				<EnvGrants channels={channels} office={office} pi={pi} thing={open} />
				<div className={styles.envColumn}>
					<ThingPart part="Settings" thing={open as never} workspace={pi} />
				</div>
			</div>
		);
	return (
		<div className={styles.envPage} data-slack-environments="">
			<p className={styles.note}>{t("envNote")}</p>
			<div className={styles.envList}>
				{known.list.map((each) => (
					<button
						className={styles.envRow}
						data-slack-env-row={each.name}
						key={each.id}
						onClick={() => setOpen(each.id)}
						style={tone(each)}
						type="button"
					>
						<span className={styles.envDot} />
						<strong>{each.name}</strong>
						<span>
							{each.production ? <span className={styles.envBadge}>⚠ {t("production")}</span> : null}
							{each.enabled ? null : <span className={styles.badge}>{t("envOff")}</span>}
						</span>
						<span className={styles.aside}>
							{each.source === "http" ? t("envHttp") : each.source === "fixed" ? t("envFixed") : each.source}
						</span>
						<span className={each.error === "" ? styles.aside : styles.envError}>
							{each.error !== ""
								? each.error
								: each.validUntil > Date.now()
									? t(
											"tokenValid",
											new Date(each.validUntil).toLocaleTimeString([], {
												hour: "numeric",
												minute: "2-digit",
											}),
										)
									: t("noToken")}
						</span>
						<span className={styles.aside}>{t("usedBy", usedBy(office, each.id, channels))}</span>
					</button>
				))}
				{known.list.length === 0 ? <p className={styles.empty}>{t("noEnvironments")}</p> : null}
			</div>
			{onAdd === undefined ? null : (
				<form
					className={styles.envAdd}
					onSubmit={(event) => {
						event.preventDefault();
						if (name.trim() === "") return;
						onAdd(name.trim(), (id) => {
							setName("");
							known.refresh();
							setOpen(id);
						});
					}}
				>
					<input
						aria-label={t("envName")}
						className={styles.filter}
						data-slack-env-name=""
						onChange={(event) => setName(event.target.value)}
						placeholder={t("envName")}
						value={name}
					/>
					<button className={styles.secondary} data-slack-env-add="" type="submit">
						{t("envAdd")}
					</button>
				</form>
			)}
		</div>
	);
}
