// Choosing several agents: one input with the count of picks, and under it a list that stays open. Pi Roam shares no
// Base UI Combobox with plugins, so the listbox is this file's own.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useId, useRef, useState } from "react";
import styles from "./app.module.css";
import { Avatar } from "./avatar-view.tsx";
import { messages } from "./messages.ts";

export type Choice = { readonly id: string; readonly handle: string; readonly role: string };

export function AgentPicker({
	choices,
	selected,
	onChange,
	label,
	startOpen,
}: {
	readonly choices: readonly Choice[];
	readonly selected: readonly string[];
	readonly onChange: (selected: string[]) => void;
	readonly label: string;
	readonly startOpen?: boolean;
}) {
	const { t } = useMessages(messages);
	const id = useId();
	const [open, setOpen] = useState(startOpen === true);
	const [query, setQuery] = useState("");
	const [active, setActive] = useState(0);
	const input = useRef<HTMLInputElement>(null);
	const list = useRef<HTMLDivElement>(null);
	const word = query.trim().replace(/^@/, "").toLowerCase();
	const rows = choices.filter((each) => `${each.handle} ${each.role}`.toLowerCase().includes(word));
	const at = Math.min(active, Math.max(rows.length - 1, 0));
	const toggle = (value: string) =>
		onChange(selected.includes(value) ? selected.filter((each) => each !== value) : [...selected, value]);
	useEffect(() => {
		if (open) list.current?.children[at]?.scrollIntoView({ block: "nearest" });
	}, [at, open]);
	const onKeyDown = (event: React.KeyboardEvent) => {
		const move = (to: number) => {
			event.preventDefault();
			setOpen(true);
			setActive(Math.max(0, Math.min(to, rows.length - 1)));
		};
		if (event.key === "ArrowDown") move(open ? at + 1 : at);
		else if (event.key === "ArrowUp") move(open ? at - 1 : at);
		else if (open && event.key === "Home") move(0);
		else if (open && event.key === "End") move(rows.length - 1);
		else if (event.key === "Enter" || (event.key === " " && query === "")) {
			event.preventDefault();
			const row = rows[at];
			if (open && row !== undefined) toggle(row.id);
			else setOpen(true);
		} else if (event.key === "Backspace" && query === "" && selected.length > 0) {
			event.preventDefault();
			onChange(selected.slice(0, -1));
		} else if (event.key === "Escape" && open) {
			// Closes the list only: a dialog around it stays.
			event.preventDefault();
			event.stopPropagation();
			setOpen(false);
		}
	};
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: only watches the focus leave.
		<div
			className={styles.picker}
			data-slack-combobox=""
			onBlur={(event) => {
				if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
			}}
		>
			<div className={styles.control}>
				{selected.length === 0 ? null : (
					<span className={styles.countChip} data-slack-count="">
						{selected.length}
						<button
							aria-label={t("clearAll")}
							onClick={() => {
								onChange([]);
								input.current?.focus();
							}}
							type="button"
						>
							×
						</button>
					</span>
				)}
				<input
					aria-activedescendant={open && rows[at] !== undefined ? `${id}-${rows[at].id}` : undefined}
					aria-autocomplete="list"
					aria-controls={`${id}-list`}
					aria-expanded={open}
					aria-label={label}
					autoComplete="off"
					onChange={(event) => {
						setQuery(event.target.value);
						setActive(0);
						setOpen(true);
					}}
					onClick={() => setOpen(true)}
					onKeyDown={onKeyDown}
					placeholder={selected.length === 0 ? label : ""}
					ref={input}
					role="combobox"
					value={query}
				/>
				<button
					aria-label={open ? t("closeList") : t("openList")}
					className={styles.chevron}
					onClick={() => {
						setOpen(!open);
						input.current?.focus();
					}}
					onMouseDown={(event) => event.preventDefault()}
					tabIndex={-1}
					type="button"
				>
					<svg aria-hidden="true" fill="none" height="16" stroke="currentColor" viewBox="0 0 16 16" width="16">
						<path d={open ? "M4 10l4-4 4 4" : "M4 6l4 4 4-4"} />
					</svg>
				</button>
			</div>
			<div
				aria-label={label}
				aria-multiselectable="true"
				className={styles.options}
				hidden={!open}
				id={`${id}-list`}
				ref={list}
				role="listbox"
				tabIndex={-1}
			>
				{rows.map((each, index) => {
					const on = selected.includes(each.id);
					return (
						// biome-ignore lint/a11y/useKeyWithClickEvents: the keys are the input's, which keeps the focus.
						<div
							aria-selected={on}
							className={styles.option}
							data-active={index === at ? "" : undefined}
							data-slack-option={each.handle}
							id={`${id}-${each.id}`}
							key={each.id}
							onClick={() => {
								setActive(index);
								toggle(each.id);
							}}
							onMouseDown={(event) => event.preventDefault()}
							role="option"
							tabIndex={-1}
						>
							<span aria-hidden="true" className={styles.tick} data-state={on ? "checked" : "off"} />
							<Avatar handle={each.handle} />
							<span>@{each.handle}</span>
							<span className={styles.aside}>{each.role}</span>
						</div>
					);
				})}
				{rows.length === 0 ? <p className={styles.empty}>{t("noAgentMatch")}</p> : null}
			</div>
			<output aria-live="polite" className={styles.srOnly}>
				{t("chosen", selected.length)}
			</output>
		</div>
	);
}
