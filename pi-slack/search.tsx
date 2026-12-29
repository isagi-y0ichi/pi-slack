// Search: the field that suggests and checks as one types, and the results in the middle.
import { Button } from "@earendil-works/elanor-react";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import styles from "./app.module.css";
import { Avatar, Initial } from "./avatar-view.tsx";
import { chipOf, queryOf, readableDay, tokensOf } from "./chips.ts";
import type { Found } from "./contract.ts";
import type { Channel, Office } from "./data.ts";
import { messages } from "./messages.ts";
import { Line, zone } from "./said.tsx";
import { DAY_WORDS, dayOf, HAS_VALUES, MODIFIERS, parseQuery, type QueryError } from "./search-query.ts";

const ERRORS = {
	modifier: "errModifier",
	date: "errDate",
	value: "errValue",
	quote: "errQuote",
	empty: "errEmpty",
} as const satisfies Record<QueryError["code"], string>;

/** What could finish the last word of `query`. */
function completions(
	query: string,
	channels: readonly Channel[],
	handles: readonly string[],
	environments: readonly string[],
): string[] {
	const word = /(?:^|\s)(-?[^\s"]*)$/.exec(query)?.[1];
	if (word === undefined || word === "" || word === "-") return [];
	const sign = word.startsWith("-") ? "-" : "";
	const body = word.slice(sign.length);
	const colon = body.indexOf(":");
	const all =
		colon < 0
			? MODIFIERS.map((modifier) => `${modifier}:`)
			: (
					{
						from: ["me", ...handles.map((handle) => `@${handle}`)],
						in: [
							"me",
							...channels.map((channel) => `#${channel.name}`),
							...handles.map((handle) => `@${handle}`),
						],
						before: [...DAY_WORDS],
						after: [...DAY_WORDS],
						on: [...DAY_WORDS],
						has: [...HAS_VALUES],
						is: ["thread"],
						env: [...environments],
					}[body.slice(0, colon)] ?? []
				).map((value) => `${body.slice(0, colon)}:${value}`);
	return all
		.filter((each) => each.startsWith(body) && each !== body)
		.slice(0, 8)
		.map((each) => sign + each);
}

export function SearchField({
	channels,
	handles,
	environments,
	me,
	onSearch,
	showing,
}: {
	/** Whether the results are on screen. */
	readonly showing: boolean;
	readonly channels: readonly Channel[];
	readonly handles: readonly string[];
	readonly environments: readonly string[];
	/** The reader's name, for `from:me`. */
	readonly me: string;
	readonly onSearch: (query: string) => void;
}) {
	const { t } = useMessages(messages);
	// The query is `tokens` with `draft`, the word being typed, at `caret` among them.
	const [field, setField] = useState(EMPTY);
	const [focused, setFocused] = useState(false);
	const [active, setActive] = useState(-1);
	const input = useRef<HTMLInputElement>(null);
	const wanted = useRef<number>(null);
	const { tokens, caret, draft, selected, all } = field;
	const today = dayOf(Date.now(), zone());
	const query = queryOf([...tokens.slice(0, caret), draft, ...tokens.slice(caret)]);
	// Leaving the results clears the field.
	useEffect(() => {
		if (!showing) setField(EMPTY);
	}, [showing]);
	useLayoutEffect(() => {
		if (wanted.current !== null) input.current?.setSelectionRange(wanted.current, wanted.current);
		wanted.current = null;
		if (document.activeElement === input.current)
			input.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
	});
	const offered = focused ? completions(draft, channels, handles, environments) : [];
	const error = parseQuery(query, today).error;
	// What is still being typed is not wrong yet.
	const typing = focused && error !== null && draft.endsWith(error.token) && ["empty", "quote"].includes(error.code);
	const shown = error === null || typing || offered.length > 0 ? undefined : error;

	const change = (next: Partial<typeof EMPTY>) => setField((now) => ({ ...now, selected: null, all: false, ...next }));
	/** `tokens` with `added` at the caret, which moves past them. */
	const insert = (added: readonly string[], rest = "") =>
		change({
			tokens: [...tokens.slice(0, caret), ...added, ...tokens.slice(caret)],
			caret: caret + added.length,
			draft: rest,
		});
	/** Puts `token` back into the field as text, the word being typed kept where it was. */
	const edit = (at: number) => {
		const list = [...tokens];
		let index = at;
		if (draft !== "") {
			list.splice(caret, 0, draft);
			if (at >= caret) index++;
		}
		const [token = ""] = list.splice(index, 1);
		change({ tokens: list, caret: index, draft: token });
		wanted.current = token.length;
		input.current?.focus();
	};
	const type = (value: string) => {
		const words = tokensOf(value);
		const last = words.at(-1) ?? "";
		const open = /^-?"/.test(last) && !/^-?"[^"]*"$/.test(last);
		if (!open && /\s$/.test(value)) insert(words);
		else if (words.length > 1) insert(words.slice(0, -1), last);
		else change({ draft: value });
		setFocused(true);
		setActive(-1);
	};
	const pick = (value: string) => {
		if (value.endsWith(":")) change({ draft: value });
		else insert([value]);
		setActive(-1);
	};
	/** Moves the caret one step left (`-1`) or right past the neighbour there: a chip is passed, a word entered. */
	const step = (side: -1 | 1) => {
		const list = [...tokens];
		let at = caret;
		if (draft !== "") {
			list.splice(at, 0, draft);
			// The word left stays on the side the caret leaves it.
			if (side > 0) at++;
		}
		const index = side < 0 ? at - 1 : at;
		const next = list[index];
		if (next === undefined) return;
		if (chipOf(next, today).kind === "text") {
			list.splice(index, 1);
			change({ tokens: list, caret: index, draft: next });
			wanted.current = side < 0 ? next.length : 0;
		} else change({ tokens: list, caret: at + side, draft: "" });
	};
	const remove = (at: number) =>
		change({ tokens: tokens.filter((_, index) => index !== at), caret: at < caret ? caret - 1 : caret });
	const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
		const { selectionStart: from, selectionEnd: to } = event.currentTarget;
		const atStart = from === 0 && to === 0;
		const atEnd = from === draft.length && to === draft.length;
		const command = event.ctrlKey || event.metaKey;
		if (command && event.key.toLowerCase() === "a" && tokens.length > 0) {
			event.preventDefault();
			event.currentTarget.select();
			setField((now) => ({ ...now, all: true, selected: null }));
		} else if (all && (event.key === "Backspace" || event.key === "Delete")) {
			event.preventDefault();
			setField(EMPTY);
		} else if (event.key === "Escape") {
			setFocused(false);
			setField((now) => ({ ...now, selected: null, all: false }));
		} else if (offered.length > 0 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
			event.preventDefault();
			const by = event.key === "ArrowDown" ? 1 : -1;
			setActive((now) => (Math.max(now, by > 0 ? -1 : 0) + by + offered.length) % offered.length);
		} else if (offered.length > 0 && (event.key === "Tab" || (event.key === "Enter" && active >= 0))) {
			event.preventDefault();
			pick(offered[Math.max(active, 0)]!);
		} else if (event.key === "Enter" && selected !== null) {
			event.preventDefault();
			edit(selected);
		} else if (event.key === "Backspace" && atStart) {
			event.preventDefault();
			if (selected !== null) return remove(selected);
			const previous = tokens[caret - 1];
			if (previous === undefined) return;
			if (chipOf(previous, today).kind !== "text") return setField((now) => ({ ...now, selected: caret - 1 }));
			// Deleting the space before a word joins it to the one typed.
			change({
				tokens: tokens.filter((_, index) => index !== caret - 1),
				caret: caret - 1,
				draft: previous + draft,
			});
			wanted.current = previous.length;
		} else if (event.key === "Delete" && atEnd) {
			if (selected !== null) {
				event.preventDefault();
				remove(selected);
			} else if (tokens[caret] !== undefined && chipOf(tokens[caret], today).kind !== "text") {
				event.preventDefault();
				setField((now) => ({ ...now, selected: caret }));
			}
		} else if (event.key === "ArrowLeft" && atStart && !event.shiftKey) {
			event.preventDefault();
			step(-1);
		} else if (event.key === "ArrowRight" && atEnd && !event.shiftKey) {
			event.preventDefault();
			step(1);
		} else if (event.key === "Home" && !event.shiftKey) {
			event.preventDefault();
			change({ tokens: tokensOf(query), caret: 0, draft: "" });
		} else if (event.key === "End" && !event.shiftKey) {
			event.preventDefault();
			const list = tokensOf(query);
			change({ tokens: list, caret: list.length, draft: "" });
		}
	};
	/** The plain query, when all of the field (or nothing in particular) is being copied. */
	const copy = (event: React.ClipboardEvent) => {
		const box = input.current;
		if (!all && box !== null && box.selectionStart !== box.selectionEnd) return false;
		event.preventDefault();
		event.clipboardData.setData("text/plain", query);
		return true;
	};
	const drawn = (token: string, at: number) => (
		<Chip
			key={`${at}:${token}`}
			me={me}
			onEdit={() => edit(at)}
			selected={all || selected === at}
			today={today}
			token={token}
		/>
	);
	return (
		<form
			className={styles.search}
			onCopy={copy}
			onCut={(event) => {
				if (copy(event)) setField(EMPTY);
			}}
			onSubmit={(event) => {
				event.preventDefault();
				setFocused(false);
				if (query === "" || error !== null) return;
				insert(draft === "" ? [] : [draft]);
				onSearch(query);
			}}
		>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: a press on the field's room focuses its input. */}
			<div
				className={styles.searchBox}
				data-slack-search-box=""
				onMouseDown={(event) => {
					if (event.target !== event.currentTarget) return;
					event.preventDefault();
					input.current?.focus();
				}}
			>
				{tokens.slice(0, caret).map((token, at) => drawn(token, at))}
				<input
					aria-label={t("searchLabel")}
					className={styles.searchInput}
					data-end={caret === tokens.length ? "" : undefined}
					data-slack-search=""
					onBlur={() => setFocused(false)}
					onChange={(event) => type(event.target.value)}
					onFocus={() => setFocused(true)}
					onKeyDown={onKeyDown}
					onPaste={(event) => {
						event.preventDefault();
						const { selectionStart: from, selectionEnd: to } = event.currentTarget;
						const pasted = event.clipboardData.getData("text/plain");
						if (all) {
							const list = tokensOf(pasted);
							change({ tokens: list, caret: list.length, draft: "" });
						} else insert(tokensOf(draft.slice(0, from ?? 0) + pasted + draft.slice(to ?? 0)));
					}}
					placeholder={tokens.length === 0 ? t("searchPlaceholder") : ""}
					ref={input}
					style={caret === tokens.length ? undefined : { inlineSize: `${draft.length + 1}ch` }}
					value={draft}
				/>
				{tokens.slice(caret).map((token, at) => drawn(token, caret + at))}
			</div>
			{offered.length === 0 ? null : (
				<div aria-label={t("suggestions")} className={styles.completions} role="listbox">
					{offered.map((each, at) => (
						<button
							aria-selected={at === active}
							className={styles.row}
							key={each}
							onMouseDown={(event) => {
								event.preventDefault();
								pick(each);
							}}
							role="option"
							type="button"
						>
							{each}
						</button>
					))}
				</div>
			)}
			{shown === undefined ? null : (
				<p className={styles.searchError} role="alert">
					{t(ERRORS[shown.code], shown.token)}
				</p>
			)}
		</form>
	);
}

const EMPTY = {
	tokens: [] as string[],
	caret: 0,
	draft: "",
	selected: null as number | null,
	all: false,
};

const REASONS = {
	modifier: "chipModifier",
	date: "chipDate",
	value: "chipValue",
	quote: "chipQuote",
	empty: "chipEmpty",
} as const satisfies Record<QueryError["code"], string>;

/** One finished word of the query: a plain word as words, a modifier or phrase as a chip. */
function Chip({
	token,
	today,
	me,
	selected,
	onEdit,
}: {
	readonly token: string;
	readonly today: string;
	readonly me: string;
	readonly selected: boolean;
	readonly onEdit: () => void;
}) {
	const { t } = useMessages(messages);
	const shown = chipOf(token, today);
	const body = () => {
		if (shown.kind === "text") return token;
		if (shown.kind === "error")
			return (
				<>
					<span aria-hidden="true">⚠</span>
					{token}
					<em>{t(REASONS[shown.code])}</em>
				</>
			);
		const { key, value, negated } = shown;
		const handle = value.startsWith("@") ? value.slice(1).toLowerCase() : undefined;
		const day = key === "before" || key === "after" || key === "on";
		return (
			<>
				{negated ? (
					<span aria-label={t("notWord")} className={styles.minus} role="img">
						−
					</span>
				) : null}
				{key === "text" ? (
					<span>“{value}”</span>
				) : (
					<>
						<em>{key}</em>
						{handle !== undefined ? <Avatar handle={handle} /> : null}
						{key === "from" && value.toLowerCase() === "me" ? <Initial name={me} /> : null}
						<span>{day ? readableDay(value, today) : value}</span>
					</>
				)}
			</>
		);
	};
	return (
		<button
			className={shown.kind === "text" ? styles.word : styles.token}
			data-negated={shown.kind === "chip" && shown.negated ? "" : undefined}
			data-slack-chip={shown.kind === "text" ? undefined : token}
			data-slack-word={shown.kind === "text" ? token : undefined}
			data-error={shown.kind === "error" ? "" : undefined}
			data-selected={selected ? "" : undefined}
			onClick={onEdit}
			onMouseDown={(event) => event.preventDefault()}
			tabIndex={-1}
			title={token}
			type="button"
		>
			{body()}
		</button>
	);
}

export function Results({
	query,
	office,
	channels,
	onOpen,
}: {
	readonly query: string;
	readonly office: Office;
	readonly channels: readonly Channel[];
	readonly onOpen: (channel: string, message: string) => void;
}) {
	const { t } = useMessages(messages);
	const search = office.held?.can.read?.search;
	const action = useAction(office.held);
	const [page, setPage] = useState<{ readonly results: readonly Found[]; readonly next: string | null }>();
	const names = channels.map((channel) => `${channel.id}\t${channel.name}`).join("\n");
	const load = useCallback(
		(before: string | undefined, earlier: readonly Found[]) => {
			if (search === undefined) return;
			action.overlap(async (ctx) => {
				const listed = names
					.split("\n")
					.filter((line) => line !== "")
					.map((line) => {
						const [id = "", name = ""] = line.split("\t");
						return { id, name };
					});
				const args = { query, zone: zone(), channels: listed, ...(before === undefined ? {} : { before }) };
				const found = await search(args, ctx);
				setPage({ results: [...earlier, ...found.results], next: found.next });
			});
		},
		[search, query, names, action.overlap],
	);
	useEffect(() => load(undefined, []), [load]);
	return (
		<div className={styles.page} data-slack-results="">
			<p className={styles.note}>
				{page !== undefined ? t("results", page.results.length) : action.error === undefined ? t("loading") : ""} ·{" "}
				{t("searchHint")}
			</p>
			<ErrorLine text={action.error} />
			{action.error === undefined ? null : (
				<Button hierarchy="secondary" onClick={() => load(undefined, [])}>
					{t("tryAgain")}
				</Button>
			)}
			{page?.results.length === 0 ? <p className={styles.empty}>{t("noResults")}</p> : null}
			{page?.results.map(({ channel, name, message }) => (
				<div className={styles.result} data-slack-result="" key={message.id}>
					<button className={styles.link} onClick={() => onOpen(channel, message.id)} type="button">
						{channel === "" ? t("notesPlace") : channel.startsWith("dm:") ? `@${name}` : `#${name}`}
					</button>
					<Line at={message.at} author={message.author} dateToo head text={message.text} />
				</div>
			))}
			{page?.next == null ? null : (
				<Button hierarchy="secondary" onClick={() => load(page.next!, page.results)} pending={action.pending}>
					{t("more")}
				</Button>
			)}
		</div>
	);
}
