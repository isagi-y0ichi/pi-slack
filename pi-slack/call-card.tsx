// A tool call as a person decides on it: what it does, each argument in a form of its own, and the call as sent.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useId, useRef, useState } from "react";
import styles from "./app.module.css";
import { type Act, describeCall, marked, type Part, visible } from "./args.ts";
import { messages } from "./messages.ts";

/** Text with its hidden characters marked. */
function Marked({ text }: { readonly text: string }) {
	return marked(text).map((each, at) =>
		each.hidden ? (
			// biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one text never move.
			<mark className={styles.hiddenChar} key={at}>
				{each.text}
			</mark>
		) : (
			each.text
		),
	);
}

/** A block cut at a height; when it is, a bar says how much there is and shows it all. */
function Block({ lines, children }: { readonly lines: number; readonly children: React.ReactNode }) {
	const { t } = useMessages(messages);
	const box = useRef<HTMLDivElement>(null);
	const id = useId();
	const [open, setOpen] = useState(false);
	const [cut, setCut] = useState(false);
	useEffect(() => {
		const element = box.current;
		if (element === null) return;
		const measure = () => setCut((was) => (open ? was : element.scrollHeight > element.clientHeight + 1));
		const seen = new ResizeObserver(measure);
		seen.observe(element);
		measure();
		return () => seen.disconnect();
	}, [open]);
	return (
		<div className={styles.callBlock}>
			<div className={styles.callText} data-open={open ? "" : undefined} id={id} ref={box}>
				{children}
			</div>
			{cut ? (
				<button
					aria-controls={id}
					aria-expanded={open}
					className={styles.callMore}
					data-slack-call-more=""
					onClick={() => setOpen(!open)}
					type="button"
				>
					{open ? t("showLess") : t("showAllLines", lines)}
				</button>
			) : null}
		</div>
	);
}

const linesOf = (text: string) => text.split("\n");

function Changed({ before, after }: { readonly before: string; readonly after: string }) {
	const { t } = useMessages(messages);
	const side = (text: string, sign: "-" | "+") =>
		text === ""
			? null
			: linesOf(text).map((line, at) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: the lines of one text never move.
					<div className={styles.callLine} data-sign={sign} key={`${sign}${at}`}>
						<span aria-hidden="true">{sign === "-" ? "−" : "+"}</span>
						<span className={styles.srOnly}>{t(sign === "-" ? "lineRemoved" : "lineAdded")}</span>
						<code>
							<Marked text={line} />
						</code>
					</div>
				));
	return (
		<Block lines={(before === "" ? 0 : linesOf(before).length) + (after === "" ? 0 : linesOf(after).length)}>
			{side(before, "-")}
			{side(after, "+")}
		</Block>
	);
}

function PartView({ part, act }: { readonly part: Exclude<Part, { kind: "row" }>; readonly act: Act }) {
	const { t } = useMessages(messages);
	if (part.kind === "change") return <Changed after={part.after} before={part.before} />;
	return (
		<>
			{part.name === "" ? null : (
				<span className={styles.callName}>
					{act === "write" && part.name === "content" ? t("argContent") : <Marked text={part.name} />}
				</span>
			)}
			<Block lines={linesOf(part.text).length}>
				<div className={styles.callCode} data-prompt={part.prompt ? "" : undefined}>
					<code>
						<Marked text={part.text} />
					</code>
				</div>
			</Block>
		</>
	);
}

/** Names a person reads for the arguments of Pi Roam's own tools; any other shows as sent. */
const NAMES = { path: "argPath", timeout: "argTimeout", cwd: "argCwd", window: "argWindow", keys: "argKeys" } as const;

export function CallCard({ tool, args }: { readonly tool: string; readonly args: string }) {
	const { t } = useMessages(messages);
	const [raw, setRaw] = useState(false);
	const call = describeCall(tool, args);
	const rows = call.parts.filter((part) => part.kind === "row");
	const rest = call.parts.filter((part) => part.kind !== "row");
	return (
		<div className={styles.call} data-slack-call={call.act}>
			{call.hidden > 0 ? (
				<p className={styles.callWarning} data-slack-hidden={call.hidden}>
					{t("hiddenChars", call.hidden)}
				</p>
			) : null}
			{raw ? (
				<Block lines={linesOf(args).length}>
					<div className={styles.callCode} data-slack-args="">
						<code>{visible(args)}</code>
					</div>
				</Block>
			) : (
				<>
					{rows.length === 0 ? null : (
						<dl className={styles.callRows}>
							{rows.map((row) => (
								<div key={row.name}>
									<dt>
										{Object.hasOwn(NAMES, row.name) ? (
											t(NAMES[row.name as keyof typeof NAMES])
										) : (
											<Marked text={row.name} />
										)}
									</dt>
									<dd>
										<code>
											<Marked text={row.value} />
										</code>
									</dd>
								</div>
							))}
						</dl>
					)}
					{rest.map((part, at) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: a call's parts never move.
						<PartView act={call.act} key={at} part={part} />
					))}
				</>
			)}
			<button
				aria-pressed={raw}
				className={styles.callRaw}
				data-slack-raw=""
				onClick={() => setRaw(!raw)}
				type="button"
			>
				{raw ? t("showCard") : t("showRaw")}
			</button>
		</div>
	);
}

const TITLES = {
	command: "wantsCommand",
	edit: "wantsEdit",
	write: "wantsWrite",
	read: "wantsRead",
	terminal: "wantsTerminal",
} as const;

/** "@atlas wants to run a command". */
export function useWants() {
	const { t } = useMessages(messages);
	return (act: Act, handle: string, tool: string) =>
		act === "other" ? t("wantsToRun", handle, tool) : t(TITLES[act], handle);
}
