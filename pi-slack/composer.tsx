// A composer: a text field that suggests who to tag after `@`, and says before sending what would be refused.
import { Button, IconButton, TextArea } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import styles from "./app.module.css";
import { type Attach, PendingFiles } from "./attach.tsx";
import { Avatar } from "./avatar-view.tsx";
import { TEXT_MAX } from "./contract.ts";
import { KEYS, sends } from "./keys.ts";
import { ADMIN_ALIAS, mentionedHandles } from "./mentions.ts";
import { messages } from "./messages.ts";

/** The handle being typed before the caret. */
const TYPING = /(?<![\w@.])@([a-z0-9-]*)$/;

/** Who a channel's composer can tag. */
export type Tagging = {
	readonly members: readonly { readonly id: string; readonly handle: string; readonly role: string }[];
	/** Every agent in the registry, to say which are not members. */
	readonly known: readonly string[];
	readonly admin: string | undefined;
};

export function Composer({
	label,
	tagging,
	pending,
	send,
	attach,
	failed,
	extra,
	extraKey,
	quote,
}: {
	/** Words to put before the draft, once for each `nonce`, with the focus after them. */
	readonly quote?: { readonly text: string; readonly nonce: number } | undefined;
	/** A control beside the paperclip; `extraKey` changes with what it adds to a send. */
	readonly extra?: React.ReactNode;
	readonly extraKey?: string;
	/** The last send failed: the draft stays, and it can be tried again. */
	readonly failed?: boolean;
	/** With it, files can be attached: the paperclip, a drop or a paste. */
	readonly attach?: Attach | undefined;
	readonly label: string;
	/** `undefined`: `@` is plain text here. */
	readonly tagging?: Tagging | undefined;
	readonly pending: boolean;
	/** `request` numbers this send: a retry of the same words and files repeats it. */
	readonly send: (text: string, sent: () => void, files: string[], request: string) => void;
}) {
	const { t } = useMessages(messages);
	const [text, setText] = useState("");
	const [caret, setCaret] = useState(0);
	const [active, setActive] = useState(0);
	const [closed, setClosed] = useState(false);
	const field = useRef<HTMLTextAreaElement>(null);
	const picker = useRef<HTMLInputElement>(null);
	const [over, setOver] = useState(false);
	const query = closed || tagging === undefined ? undefined : TYPING.exec(text.slice(0, caret))?.[1];
	const offered =
		tagging === undefined
			? []
			: [
					...tagging.members,
					...(tagging.admin === undefined ? [] : [{ handle: ADMIN_ALIAS, role: t("adminAlias") }]),
				];
	const matches = query === undefined ? [] : offered.filter((each) => each.handle.startsWith(query));
	const typed = tagging === undefined ? [] : mentionedHandles(text);
	const outsider = typed.find(
		(handle) => tagging?.known.includes(handle) && !tagging.members.some((each) => each.handle === handle),
	);
	const noAdmin = tagging !== undefined && tagging.admin === undefined && typed.includes(ADMIN_ALIAS);
	const long = text.length > TEXT_MAX;
	// One line, growing with the words to eight; the style's maximum then scrolls.
	useLayoutEffect(() => {
		const area = field.current;
		if (area === null) return;
		area.style.height = "auto";
		if (text !== "") area.style.height = `${area.scrollHeight}px`;
	}, [text]);
	const insert = (before: string, after = "") => {
		const area = field.current;
		const from = area?.selectionStart ?? text.length;
		const to = area?.selectionEnd ?? from;
		const next = text.slice(0, from) + before + text.slice(from, to) + after + text.slice(to);
		const at = from + before.length + (to - from);
		setText(next);
		setCaret(at);
		setClosed(false);
		requestAnimationFrame(() => {
			area?.focus();
			area?.setSelectionRange(at, at);
		});
	};
	const pick = (handle: string) => {
		const before = text.slice(0, caret).replace(TYPING, `@${handle} `);
		setText(before + text.slice(caret));
		setCaret(before.length);
		requestAnimationFrame(() => {
			field.current?.focus();
			field.current?.setSelectionRange(before.length, before.length);
		});
	};
	const quoted = useRef(0);
	useEffect(() => {
		if (quote === undefined || quoted.current === quote.nonce) return;
		quoted.current = quote.nonce;
		setText((now) => `${quote.text}${now === "" ? "@" : now}`);
		setClosed(false);
		requestAnimationFrame(() => {
			const area = field.current;
			if (area === null) return;
			area.focus();
			area.setSelectionRange(area.value.length, area.value.length);
			setCaret(area.value.length);
		});
	}, [quote]);
	// The send under way or failed, by what it holds.
	const [attempt, setAttempt] = useState<{ readonly key: string; readonly id: string }>();
	const keyOf = (words: string) => JSON.stringify([words.trim(), attach?.ids ?? [], extraKey ?? ""]);
	const submit = () => {
		const sending = text.trim();
		const files = attach?.ids ?? [];
		if (nothing || long || pending || outsider !== undefined) return;
		const key = keyOf(text);
		const id =
			attempt?.key === key ? attempt.id : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
		setAttempt({ key, id });
		send(
			sending,
			() => {
				setText((now) => (now.trim() === sending ? "" : now));
				setAttempt(undefined);
				attach?.sent(files);
			},
			files,
			id,
		);
	};
	const nothing = attach?.waiting === true || (text.trim() === "" && (attach?.ids.length ?? 0) === 0);
	const note =
		outsider !== undefined
			? t("notMember", outsider)
			: noAdmin
				? t("noAdmin")
				: long
					? t("tooLong", TEXT_MAX)
					: undefined;
	return (
		<form
			className={styles.composer}
			data-drop={over ? "" : undefined}
			onDragLeave={(event) => {
				if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
			}}
			onDragOver={(event) => {
				if (attach === undefined || !event.dataTransfer.types.includes("Files")) return;
				event.preventDefault();
				setOver(true);
			}}
			onDrop={(event) => {
				setOver(false);
				if (attach === undefined || event.dataTransfer.files.length === 0) return;
				event.preventDefault();
				attach.add(event.dataTransfer.files);
			}}
			onPaste={(event) => {
				if (attach === undefined || event.clipboardData.files.length === 0) return;
				event.preventDefault();
				attach.add(event.clipboardData.files);
			}}
			onSubmit={(event) => {
				event.preventDefault();
				submit();
			}}
		>
			{matches.length === 0 ? null : (
				<div aria-label={t("suggestions")} className={styles.suggestions} role="listbox">
					{matches.map((each, at) => (
						<button
							aria-selected={at === Math.min(active, matches.length - 1)}
							className={styles.row}
							key={each.handle}
							onMouseDown={(event) => {
								event.preventDefault();
								pick(each.handle);
							}}
							role="option"
							type="button"
						>
							<Avatar handle={each.handle === ADMIN_ALIAS ? (tagging?.admin ?? "") : each.handle} />
							<span>@{each.handle}</span>
							<span className={styles.aside}>{each.role}</span>
						</button>
					))}
				</div>
			)}
			{attach === undefined ? null : <PendingFiles attach={attach} />}
			<div className={styles.composeBox}>
				{attach === undefined ? null : (
					<>
						<input
							data-slack-file-input=""
							hidden
							multiple
							onChange={(event) => {
								attach.add([...(event.target.files ?? [])]);
								event.target.value = "";
							}}
							ref={picker}
							type="file"
						/>
						<IconButton
							aria-label={t("attach")}
							data-slack-attach=""
							onClick={() => picker.current?.click()}
							title={t("attach")}
						>
							<svg
								aria-hidden="true"
								fill="none"
								height="16"
								stroke="currentColor"
								viewBox="0 0 16 16"
								width="16"
							>
								<path d="M13 7.5 7.8 12.700a3.200 3.200 0 0 1-4.5-4.5l5.6-5.6a2.100 2.100 0 0 1 3 3L6.300 11.200a1 1 0 0 1-1.500-1.500L10 4.500" />
							</svg>
						</IconButton>
					</>
				)}
				{extra ? <span className={styles.composeExtra}>{extra}</span> : null}
				<TextArea
					aria-label={t("messageLabel")}
					data-slack-composer=""
					onKeyDown={(event) => {
						const chosen = matches[Math.min(active, matches.length - 1)];
						if (chosen !== undefined && (KEYS.pick as readonly string[]).includes(event.key)) {
							event.preventDefault();
							pick(chosen.handle);
						} else if (chosen !== undefined && (event.key === KEYS.next[0] || event.key === KEYS.previous[0])) {
							event.preventDefault();
							const step = event.key === KEYS.next[0] ? 1 : -1;
							setActive((Math.min(active, matches.length - 1) + step + matches.length) % matches.length);
						} else if (event.key === KEYS.close[0]) setClosed(true);
						else if (sends(event, matchMedia("(pointer: coarse)").matches)) {
							event.preventDefault();
							submit();
						}
					}}
					onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
					onValueChange={(value: string) => {
						setText(value);
						setCaret(field.current?.selectionStart ?? value.length);
						setActive(0);
						setClosed(false);
					}}
					placeholder={label}
					ref={field}
					rows={1}
					value={text}
				/>
				{tagging === undefined ? null : (
					<IconButton
						aria-label={t("tagSomeone")}
						data-slack-at=""
						onClick={() => insert(/(^|\s)$/.test(text.slice(0, caret)) ? "@" : " @")}
						title={t("tagSomeone")}
					>
						<span aria-hidden="true">@</span>
					</IconButton>
				)}
				<IconButton
					aria-label={t("codeBlock")}
					data-slack-code=""
					onClick={() => insert(text.includes("\n") ? "```\n" : "`", text.includes("\n") ? "\n```" : "`")}
					title={t("codeBlock")}
				>
					<span aria-hidden="true">{"</>"}</span>
				</IconButton>
				<IconButton
					aria-label={t("send")}
					data-slack-send=""
					disabled={nothing || long || outsider !== undefined || pending}
					title={t("send")}
					type="submit"
				>
					<svg aria-hidden="true" fill="currentColor" height="16" viewBox="0 0 16 16" width="16">
						<path d="M1.5 2.2 15 8 1.5 13.8 3.6 8.8 9 8 3.6 7.2z" />
					</svg>
				</IconButton>
			</div>
			{note === undefined ? null : <span className={styles.note}>{note}</span>}
			{failed === true && !pending && attempt?.key === keyOf(text) ? (
				<div className={styles.retry} data-slack-retry="">
					<span className={styles.note}>{t("notSent")}</span>
					<Button hierarchy="secondary" onClick={submit}>
						{t("retry")}
					</Button>
				</div>
			) : null}
		</form>
	);
}
