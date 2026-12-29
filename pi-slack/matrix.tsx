// The tools grid: tools down, who has them across. Cells have one size, so pressing one moves nothing. A phone, and the
// side pane, show the same facts as a list of tools, each opening its own rows.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import styles from "./app.module.css";
import { Avatar } from "./avatar-view.tsx";
import { askable } from "./gated.ts";
import type { Rule } from "./grants.ts";
import {
	type Column,
	cellOf,
	columnKey,
	type Group,
	groupOf,
	runsCommands,
	type Scope,
	toggled,
} from "./matrix-model.ts";
import { messages } from "./messages.ts";
import { PRESETS, type Preset } from "./presets.ts";

export type GridTool = {
	readonly thing: string;
	readonly name: string;
	readonly kind: string;
	/** The channel the tool lives in; `null`: a Pi-wide one. */
	readonly local: string | null;
	readonly rules: readonly Rule[];
	/** The grants among `rules` that ask a person first. */
	readonly asks: readonly Rule[];
};

type Shared = {
	readonly tools: readonly GridTool[];
	readonly columns: readonly Column[];
	readonly scope: Scope;
	/** Writes a tool's grants; without it the grid is read only. */
	readonly onRules: ((thing: string, next: { rules: Rule[]; asks: Rule[] }) => void) | undefined;
	/** Asks to see what a preset would change for an agent. */
	readonly onPreset?: ((member: string, preset: Preset) => void) | undefined;
};

const GROUPS = [
	["tools", "groupTools"],
	["mcp", "groupMcp"],
	["skills", "groupSkills"],
] as const satisfies readonly (readonly [Group, string])[];

const FROM = { everyone: "fromEveryone", admin: "fromAdmin" } as const;

function useColumnName() {
	const { t } = useMessages(messages);
	return (column: Column) =>
		column.kind === "everyone"
			? t("colEveryone")
			: column.kind === "channel"
				? t("colChannel")
				: column.kind === "admin"
					? t("colAdmin")
					: `@${column.handle}`;
}

function CellBox({
	tool,
	column,
	scope,
	onRules,
}: {
	readonly tool: GridTool;
	readonly column: Column;
	readonly scope: Scope;
	readonly onRules: Shared["onRules"];
}) {
	const { t } = useMessages(messages);
	const name = useColumnName();
	const cell = cellOf(tool.rules, tool.asks, column, scope, tool.local);
	const next = toggled(tool.rules, tool.asks, column, scope, tool.local, askable(tool.kind));
	const state = cell.direct ? "checked" : cell.from !== null ? "inherited" : cell.closed ? "closed" : "off";
	const word = cell.mode === "ask" ? t("modeAsk") : cell.mode === "allow" ? t("modeAllow") : t("modeOff");
	const why =
		cell.from === null
			? cell.closed
				? t("onlyInChannel")
				: undefined
			: cell.from === "channel"
				? t("fromChannel", scope!.name)
				: t(FROM[cell.from]);
	const label = `${tool.name} · ${name(column)} · ${word}${why === undefined ? "" : ` · ${why}`}`;
	return (
		// biome-ignore lint/a11y/useSemanticElements: a checkbox with a third, inherited look and its own words.
		<button
			aria-checked={cell.mode === "ask" ? "mixed" : cell.mode === "allow"}
			aria-disabled={onRules === undefined || next === null}
			aria-label={label}
			className={styles.cellButton}
			data-slack-cell={`${tool.name}|${columnKey(column)}`}
			data-mode={cell.mode}
			data-state={state}
			onClick={() => (next === null ? undefined : onRules?.(tool.thing, next))}
			role="checkbox"
			title={label}
			type="button"
		>
			{cell.mode === "ask" ? (
				<span aria-hidden="true" className={styles.askMark} data-state={state}>
					{t("modeAskShort")}
				</span>
			) : (
				<span aria-hidden="true" className={styles.tick} data-state={state} />
			)}
		</button>
	);
}

function ToolName({ tool }: { readonly tool: GridTool }) {
	const { t } = useMessages(messages);
	return (
		<span className={styles.toolName}>
			<span className={styles.grow} title={tool.name}>
				{tool.name}
			</span>
			{runsCommands(tool.kind) ? (
				<span aria-label={t("runsCommands")} className={styles.warning} role="img" title={t("runsCommands")}>
					⚠
				</span>
			) : null}
		</span>
	);
}

const grouped = (tools: readonly GridTool[]) =>
	GROUPS.map(([group, label]) => ({
		group,
		label,
		rows: tools.filter((tool) => groupOf(tool.kind) === group),
	})).filter(({ rows }) => rows.length > 0);

export function Matrix({ tools, columns, scope, onRules, onPreset }: Shared) {
	const { t } = useMessages(messages);
	const name = useColumnName();
	return (
		<div className={styles.matrixScroll} data-slack-matrix="">
			<table
				className={styles.matrix}
				style={{
					inlineSize: `${columns.reduce((sum, column) => sum + (column.kind === "agent" ? 7 : 7.5), 15)}rem`,
				}}
			>
				<thead>
					<tr data-slack-head="">
						<th className={styles.toolColumn} scope="col">
							{t("tool")}
						</th>
						{columns.map((column) => (
							<th
								className={column.kind === "agent" ? undefined : styles.scopeColumn}
								data-slack-column={columnKey(column)}
								key={columnKey(column)}
								scope="col"
								title={name(column)}
							>
								{column.kind === "agent" ? (
									<span className={styles.agentHead}>
										<Avatar handle={column.handle} />
										<span className={styles.headName}>{name(column)}</span>
										{onPreset === undefined ? null : (
											<PresetSelect
												handle={column.handle}
												onPick={(preset) => onPreset(column.member, preset)}
											/>
										)}
									</span>
								) : (
									name(column)
								)}
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{grouped(tools).map(({ group, label, rows }) => [
						<tr className={styles.groupRow} key={group}>
							<th className={styles.toolColumn} scope="rowgroup">
								{t(label)}
							</th>
							<td colSpan={columns.length} />
						</tr>,
						...rows.map((tool) => (
							<tr data-slack-tool={tool.name} key={tool.thing}>
								<th className={styles.toolColumn} scope="row">
									<ToolName tool={tool} />
								</th>
								{columns.map((column) => (
									<td key={columnKey(column)}>
										<CellBox column={column} onRules={onRules} scope={scope} tool={tool} />
									</td>
								))}
							</tr>
						)),
					])}
				</tbody>
			</table>
		</div>
	);
}

export function ToolList({ tools, columns, scope, onRules }: Shared) {
	const { t } = useMessages(messages);
	const name = useColumnName();
	const [open, setOpen] = useState<string>();
	const tool = tools.find((each) => each.thing === open);
	const has = (each: GridTool) =>
		columns.filter((column) => {
			if (column.kind !== "agent") return false;
			const cell = cellOf(each.rules, each.asks, column, scope, each.local);
			return cell.mode !== "off";
		}).length;
	if (tool !== undefined)
		return (
			<div data-slack-tool-page={tool.name}>
				<button className={styles.back} onClick={() => setOpen(undefined)} type="button">
					← {t("back")}
				</button>
				<div className={styles.toolHead}>
					<ToolName tool={tool} />
				</div>
				{columns.map((column) => {
					const cell = cellOf(tool.rules, tool.asks, column, scope, tool.local);
					return (
						<div className={styles.grantRow} key={columnKey(column)}>
							{column.kind === "agent" ? <Avatar handle={column.handle} /> : null}
							<span className={styles.grow}>{name(column)}</span>
							<span className={styles.aside}>
								{cell.mode === "ask" ? `${t("modeAsk")} ` : ""}
								{cell.from === null || cell.direct
									? ""
									: cell.from === "channel"
										? t("fromChannel", scope!.name)
										: t(FROM[cell.from])}
							</span>
							<CellBox column={column} onRules={onRules} scope={scope} tool={tool} />
						</div>
					);
				})}
			</div>
		);
	return (
		<div data-slack-tool-list="">
			{grouped(tools).map(({ group, label, rows }) => (
				<section key={group}>
					<h3 className={styles.heading}>{t(label)}</h3>
					{rows.map((each) => (
						<button
							className={styles.grantRow}
							data-slack-tool={each.name}
							key={each.thing}
							onClick={() => setOpen(each.thing)}
							type="button"
						>
							<ToolName tool={each} />
							<span className={styles.aside}>{t("agentCount", has(each))}</span>
							<span aria-hidden="true">›</span>
						</button>
					))}
				</section>
			))}
		</div>
	);
}

export function PresetSelect({
	handle,
	onPick,
}: {
	readonly handle: string;
	readonly onPick: (preset: Preset) => void;
}) {
	const { t } = useMessages(messages);
	return (
		<select
			aria-label={t("presetFor", handle)}
			className={styles.preset}
			data-slack-preset={handle}
			onChange={(event) => onPick(event.target.value as Preset)}
			value=""
		>
			<option disabled value="">
				{t("preset")}
			</option>
			{PRESETS.map((each) => (
				<option key={each} value={each}>
					{t(each)}
				</option>
			))}
		</select>
	);
}
