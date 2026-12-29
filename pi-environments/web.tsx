// An environment's settings, and the card a person decides a call on. A secret goes one way: typed here, sent, never
// read back.
import { defineFacet } from "@earendil-works/pi-roam/v1";
import {
	BuildIcon,
	ErrorLine,
	type RequestFormProps,
	requestForm,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { type MouseEvent, useEffect, useRef, useState } from "react";
import { type Config, destinations } from "./config.ts";
import { type Card, type Entry, EnvCall, EnvironmentKind, type View } from "./contract.ts";
import styles from "./env.module.css";
import { hiddenIn, marked } from "./marks.ts";
import { messages } from "./messages.ts";
import { STILL, useStill } from "./still.ts";

export const TONES: Record<string, string> = {
	blue: "#5b8def",
	green: "#4caf7d",
	amber: "#d9a13b",
	red: "#e0604c",
	violet: "#9b7ede",
};
const tone = (colour: string) => ({ "--tone": TONES[colour] ?? TONES.blue }) as React.CSSProperties;

/** `text` with each hidden character shown as its code. */
function Seen({ text }: { readonly text: string }) {
	return marked(text).map((each, at) =>
		each.hidden ? (
			// biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one text, never reordered.
			<mark className={styles.hidden} key={at}>
				{each.text}
			</mark>
		) : (
			each.text
		),
	);
}

export function CallForm({
	input,
	canAnswer,
	status,
	pending,
	failed,
	answer,
}: RequestFormProps<Card, { allow: boolean; reason?: string }>) {
	const [reason, setReason] = useState("");
	const [moved, setMoved] = useState(false);
	/** When Approve was pressed the first time, for production, which takes two; 0: not yet. */
	const [armed, setArmed] = useState(0);
	const buttons = useRef<HTMLDivElement>(null);
	const still = useStill(buttons);
	// A card that arrived or filled in above this one moves it: a press aimed elsewhere decides nothing.
	const decide = (event: MouseEvent, value: { allow: boolean; reason?: string }) => {
		const aimed = still(event);
		setMoved(!aimed);
		if (!aimed) return setArmed(0);
		if (value.allow && input.production) {
			if (armed === 0) return setArmed(performance.now());
			// A double click is one press.
			if (performance.now() - armed < STILL) return;
		}
		void answer(value);
	};
	const url = input.url ?? `${input.host}${input.path}`;
	const headers = input.headers ?? [];
	const hidden = hiddenIn(
		input.name,
		input.summary,
		input.method,
		url,
		input.body,
		...headers.flatMap((each) => [each.name, each.value]),
		...input.fields.flatMap((each) => [each.name, each.value]),
	);
	return (
		<div className={styles.card} data-env-approval={input.name}>
			<div className={styles.where} data-production={input.production ? "" : undefined} style={tone(input.colour)}>
				<span aria-hidden="true">{input.production ? "⚠" : "●"}</span>
				<strong>
					<Seen text={input.name} />
				</strong>
				{input.production ? <span className={styles.badge}>Production</span> : null}
			</div>
			{hidden === 0 ? null : (
				<p className={styles.warning}>
					{hidden === 1
						? "Contains 1 hidden character, marked below"
						: `Contains ${hidden} hidden characters, marked below`}
				</p>
			)}
			<p className={styles.target}>
				{input.method} <Seen text={url} />
			</p>
			<strong>
				<Seen text={input.summary} />
			</strong>
			{input.fields.length > 0 ? (
				<dl className={styles.fields}>
					{input.fields.map((field) => (
						<div key={field.name} style={{ display: "contents" }}>
							<dt>
								<Seen text={field.name} />
							</dt>
							<dd>
								<Seen text={field.value} />
							</dd>
						</div>
					))}
				</dl>
			) : null}
			{headers.length > 0 ? (
				<dl className={styles.fields} data-env-headers="">
					{headers.map((header) => (
						<div key={header.name} style={{ display: "contents" }}>
							<dt>
								<Seen text={header.name} />
							</dt>
							<dd>
								<Seen text={header.value} />
							</dd>
						</div>
					))}
				</dl>
			) : null}
			{input.body === "" ? null : (
				<pre className={styles.body}>
					<Seen text={input.body} />
				</pre>
			)}
			{status !== "open" ? null : (
				<div className={styles.decide} ref={buttons}>
					<span className={styles.hint}>
						{canAnswer ? "Approves this one call only." : "You can't decide this."}
					</span>
					{canAnswer ? (
						<>
							<input
								aria-label="Reason (optional)"
								className={styles.reason}
								data-env-reason=""
								disabled={pending}
								maxLength={500}
								onChange={(event) => setReason(event.target.value)}
								placeholder="Reason (optional)"
								value={reason}
							/>
							<button
								className={styles.button}
								data-env-deny=""
								disabled={pending}
								onClick={(event) =>
									decide(
										event,
										reason.trim() === "" ? { allow: false } : { allow: false, reason: reason.trim() },
									)
								}
								type="button"
							>
								Deny
							</button>
							<button
								className={styles.main}
								data-env-approve={armed === 0 ? "" : "confirm"}
								data-production={input.production ? "" : undefined}
								disabled={pending}
								onClick={(event) => decide(event, { allow: true })}
								type="button"
							>
								{!input.production
									? "Approve"
									: armed === 0
										? "Approve in production…"
										: "Confirm in production"}
							</button>
						</>
					) : null}
				</div>
			)}
			{armed !== 0 && status === "open" ? (
				// Below the buttons, so that saying it does not move them.
				<output className={styles.warning}>
					This changes <Seen text={input.name} />, in production. Read the call above, then confirm.
				</output>
			) : null}
			{moved && status === "open" ? (
				<output className={styles.warning} data-env-moved="">
					This card just moved, so nothing was decided. Press again.
				</output>
			) : null}
			{failed ? <span className={styles.hint}>That didn't go through. Try again.</span> : null}
		</div>
	);
}

const when = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export const tokenLine = (validUntil: number, error: string) =>
	error !== "" ? error : validUntil > Date.now() ? `Token valid until ${when(validUntil)}` : "No token held";

type Held = ThingSettingsProps<typeof EnvironmentKind>["held"];
type Edit = NonNullable<Held["can"]["edit"]>;

const list = (text: string) =>
	text
		.split(/[\s,]+/)
		.map((each) => each.trim())
		.filter((each) => each !== "");

function Rule({
	label,
	value,
	options,
	disabled,
	onChange,
}: {
	readonly label: string;
	readonly value: string;
	readonly options: readonly (readonly [string, string, boolean?])[];
	readonly disabled: boolean;
	readonly onChange: (value: never) => void;
}) {
	return (
		<div className={styles.field}>
			{label}
			<div aria-label={label} className={styles.segments} role="radiogroup">
				{options.map(([key, text, barred]) => (
					// biome-ignore lint/a11y/useSemanticElements: a segmented control; each segment is a button.
					<button
						aria-checked={value === key}
						data-env-rule={`${label}:${key}`}
						disabled={disabled || barred === true}
						key={key}
						onClick={() => onChange(key as never)}
						role="radio"
						type="button"
					>
						{text}
					</button>
				))}
			</div>
		</div>
	);
}

function Secret({
	name,
	label,
	saved,
	edit,
	held,
}: {
	readonly name: string;
	readonly label: string;
	readonly saved: boolean;
	readonly edit: Edit | undefined;
	readonly held: Held;
}) {
	const [typing, setTyping] = useState(false);
	const [value, setValue] = useState("");
	const action = useAction(held.can.edit);
	const entry = !saved || typing;
	return (
		<>
			<form
				className={styles.secret}
				data-env-secret={name}
				onSubmit={(event) => {
					event.preventDefault();
					if (value === "") return;
					action.run(async (ctx) => {
						await edit?.setSecret({ name, value }, ctx);
						setValue("");
						setTyping(false);
					});
				}}
			>
				<span>{label}</span>
				{entry ? (
					<input
						aria-label={label}
						autoComplete="new-password"
						disabled={edit === undefined}
						onChange={(event) => setValue(event.target.value)}
						placeholder={saved ? "New value" : "Not saved"}
						type="password"
						value={value}
					/>
				) : (
					<span className={styles.hint}>Saved</span>
				)}
				{entry ? (
					<button className={styles.button} disabled={value === "" || action.pending} type="submit">
						Save
					</button>
				) : (
					<button
						className={styles.button}
						disabled={edit === undefined}
						onClick={() => setTyping(true)}
						type="button"
					>
						Replace
					</button>
				)}
				<button
					className={styles.button}
					disabled={edit === undefined || (!saved && !typing) || action.pending}
					onClick={() => {
						setValue("");
						if (typing) return setTyping(false);
						action.run(async (ctx) => {
							await edit?.removeSecret({ name }, ctx);
						});
					}}
					type="button"
				>
					{typing ? "Cancel" : "Remove"}
				</button>
			</form>
			<ErrorLine text={action.error} />
		</>
	);
}

function Audit({ held, stamp }: { readonly held: Held; readonly stamp: string }) {
	const read = held.can.read;
	const [entries, setEntries] = useState<readonly Entry[]>([]);
	const [more, setMore] = useState(false);
	const action = useAction(read);
	const load = (before: string) =>
		action.run(async (ctx) => {
			const page = await read!.audit({ before }, ctx);
			setEntries((was) => (before === "" ? page.entries : [...was, ...page.entries]));
			setMore(page.more);
		});
	// Read again when the token's state changes, which is when something was sent.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `stamp` is the signal; `load` is new each render.
	useEffect(() => {
		if (read !== undefined) load("");
	}, [stamp, read === undefined]);
	if (read === undefined) return null;
	return (
		<div className={styles.group} data-env-audit="">
			<h3>Audit</h3>
			<div className={styles.bar}>
				<button className={styles.button} disabled={action.pending} onClick={() => load("")} type="button">
					Refresh
				</button>
				{entries.length === 0 ? <span className={styles.hint}>Nothing sent yet.</span> : null}
			</div>
			<table className={styles.audit}>
				<tbody>
					{entries.map((entry) => (
						<tr key={entry.id}>
							<td>{when(entry.at)}</td>
							<td>{entry.agent === "" ? entry.tool : `@${entry.agent} · ${entry.tool}`}</td>
							<td>
								{entry.method} {entry.host}
								{entry.path}
							</td>
							<td>
								{entry.status === 0 ? "failed" : entry.status} · {entry.ms} ms
							</td>
							<td>{entry.by === "" ? "" : `approved by ${entry.by}`}</td>
						</tr>
					))}
				</tbody>
			</table>
			{more ? (
				<button className={styles.button} onClick={() => load(entries.at(-1)!.id)} type="button">
					Older
				</button>
			) : null}
			<ErrorLine text={action.error} />
		</div>
	);
}

function Settings({ held, view, readOnly }: { readonly held: Held; readonly view: View; readonly readOnly: boolean }) {
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held.can.edit);
	const test = useAction(held.can.edit);
	const [typed, setTyped] = useState<Config>();
	const [result, setResult] = useState<{ ok: boolean; message: string }>();
	const config = typed ?? view.config;
	const off = edit === undefined;
	const put = (part: Partial<Config>) => {
		const next = { ...config, ...part };
		// Turning production on takes "Allowed" away from changes.
		if (next.production && next.change === "allow") next.change = "ask";
		setTyped(next);
	};
	const source = view.sources.find((each) => each.id === config.source);
	const text = (key: "label" | "baseUrl" | "header" | "healthPath", label: string, hint?: string) => (
		<label className={styles.field}>
			{label}
			<input disabled={off} name={key} onChange={(e) => put({ [key]: e.target.value })} value={config[key]} />
			{hint === undefined ? null : <span className={styles.hint}>{hint}</span>}
		</label>
	);
	const hosts = (key: "allowedHosts" | "privateHosts", label: string, hint: string) => (
		<label className={styles.field}>
			{label}
			<input
				defaultValue={config[key].join(", ")}
				disabled={off}
				key={view.config[key].join()}
				name={key}
				onChange={(e) => put({ [key]: list(e.target.value) })}
			/>
			<span className={styles.hint}>{hint}</span>
		</label>
	);
	const number = (key: "timeoutMs" | "maxBytes", label: string) => (
		<label className={styles.field}>
			{label}
			<input
				disabled={off}
				name={key}
				onChange={(e) => put({ [key]: Number(e.target.value) || 0 })}
				value={config[key]}
			/>
		</label>
	);
	return (
		<div className={styles.form} data-env-settings={view.config.label}>
			<div className={styles.group}>
				<h3>Environment</h3>
				{text("label", "Name", "What agents call it: lowercase letters, digits and dashes.")}
				<label className={styles.field}>
					Colour
					<select disabled={off} onChange={(e) => put({ colour: e.target.value })} value={config.colour}>
						{Object.keys(TONES).map((each) => (
							<option key={each}>{each}</option>
						))}
					</select>
				</label>
				<label className={styles.check}>
					<input
						checked={config.production}
						disabled={off}
						name="production"
						onChange={(e) => put({ production: e.target.checked })}
						type="checkbox"
					/>
					This is production
				</label>
				<label className={styles.check}>
					<input
						checked={config.enabled}
						disabled={off}
						onChange={(e) => put({ enabled: e.target.checked })}
						type="checkbox"
					/>
					Turned on
				</label>
			</div>
			<div className={styles.group}>
				<h3>Service</h3>
				{text("baseUrl", "Base URL", "https only, except 127.0.0.1 or localhost.")}
				{hosts("allowedHosts", "Allowed hosts", "host or host:port, separated by commas. Nothing else is called.")}
				{hosts(
					"privateHosts",
					"Of those, on a private network",
					"Name a company host here to let it resolve to a 10.x, 172.16.x or 192.168.x address.",
				)}
				{text("header", "Header", "{token} is replaced on the server.")}
				{text("healthPath", "Health path")}
				{number("timeoutMs", "Time limit, ms")}
				{number("maxBytes", "Answer limit, bytes")}
			</div>
			<div className={styles.group}>
				<h3>Token</h3>
				<label className={styles.field}>
					Source
					<select
						disabled={off}
						name="source"
						onChange={(e) => put({ source: e.target.value })}
						value={config.source}
					>
						{view.sources.map((each) => (
							<option key={each.id} value={each.id}>
								{each.title}
							</option>
						))}
					</select>
				</label>
				{source?.fields.map((field) => (
					// biome-ignore lint/a11y/noLabelWithoutControl: the control is one of the two below.
					<label className={styles.field} key={field.key}>
						{field.label}
						{field.lines ? (
							<textarea
								disabled={off}
								name={field.key}
								onChange={(e) => put({ settings: { ...config.settings, [field.key]: e.target.value } })}
								rows={3}
								value={config.settings[field.key] ?? ""}
							/>
						) : (
							<input
								disabled={off}
								name={field.key}
								onChange={(e) => put({ settings: { ...config.settings, [field.key]: e.target.value } })}
								value={config.settings[field.key] ?? ""}
							/>
						)}
						{field.hint === "" ? null : <span className={styles.hint}>{field.hint}</span>}
					</label>
				))}
			</div>
			<div className={styles.group}>
				<h3>Approval rules</h3>
				<Rule
					disabled={off}
					label="Reads"
					onChange={(read) => put({ read })}
					options={[
						["allow", "Allowed"],
						["ask", "Ask first"],
						["off", "Off"],
					]}
					value={config.read}
				/>
				<Rule
					disabled={off}
					label="Changes"
					onChange={(change) => put({ change })}
					options={[
						["ask", "Ask first"],
						["off", "Off"],
						["allow", "Allowed", config.production],
					]}
					value={config.change}
				/>
				<p className={styles.hint}>
					A channel's or agent's own grant also applies; the stricter wins.
					{config.production ? " Production changes always need a person." : ""}
				</p>
			</div>
			{view.saved.length > 0 && destinations(config) !== destinations(view.config) ? (
				<p className={styles.warning} data-env-drops="">
					Saving changes where the token or a secret goes, so the saved secrets ({view.saved.join(", ")}) and the
					token are removed. Enter them again afterwards.
				</p>
			) : null}
			{off ? null : (
				<div className={styles.bar}>
					<button
						className={styles.main}
						data-env-save=""
						disabled={typed === undefined || action.pending}
						onClick={() =>
							action.run(async (ctx) => {
								await edit.set(config, ctx);
								setTyped(undefined);
								setResult(undefined);
							})
						}
						type="button"
					>
						Save
					</button>
					<button
						className={styles.button}
						disabled={typed === undefined}
						onClick={() => setTyped(undefined)}
						type="button"
					>
						Undo
					</button>
					<span className={styles.hint}>{typed === undefined ? "Saved" : "Not saved yet"}</span>
					<ErrorLine text={action.error} />
				</div>
			)}
			<div className={styles.group}>
				<h3>Secrets</h3>
				{source === undefined || source.secrets.length === 0 ? (
					<p className={styles.hint}>This source takes none.</p>
				) : null}
				{source?.secrets.map((secret) => (
					<Secret
						edit={typed?.source === undefined || typed.source === view.config.source ? edit : undefined}
						held={held}
						key={`${source.id}:${secret.name}`}
						label={secret.label}
						name={secret.name}
						saved={view.saved.includes(secret.name)}
					/>
				))}
				<p className={styles.hint}>Encrypted on this Pi. Never shown again.</p>
			</div>
			<div className={styles.group}>
				<h3>Connection</h3>
				<p className={styles.hint} data-env-token="">
					{tokenLine(view.validUntil, view.error)}
				</p>
				<div className={styles.bar}>
					<button
						className={styles.button}
						data-env-test=""
						disabled={off || typed !== undefined || test.pending}
						onClick={() =>
							test.run(async (ctx) => {
								setResult(await edit!.test({}, ctx));
							})
						}
						type="button"
					>
						Test connection
					</button>
					<span className={styles.hint} data-env-result={result === undefined ? undefined : String(result.ok)}>
						{test.pending ? "Testing…" : (result?.message ?? "")}
					</span>
				</div>
				<ErrorLine text={test.error} />
			</div>
			<Audit held={held} stamp={`${view.validUntil}:${result?.message ?? ""}`} />
		</div>
	);
}

export function EnvironmentSettings({ held, readOnly }: ThingSettingsProps<typeof EnvironmentKind>) {
	const view = useWatch(held.can.read?.view);
	if (view === undefined) return <p className={styles.hint}>Loading…</p>;
	return <Settings held={held} readOnly={readOnly === true} view={view} />;
}

export default defineFacet((_host, self) => {
	requestForm(self, EnvCall, CallForm);
	thingPage(self, EnvironmentKind, {
		title: messages.message("title"),
		icon: BuildIcon,
		views: [],
		configuration: true,
		settings: { component: EnvironmentSettings },
	});
});
