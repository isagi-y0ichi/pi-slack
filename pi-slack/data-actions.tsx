// Export and delete, beside what they act on. Deleting first says what goes, counted by the server at that moment.
import { Button } from "@earendil-works/elanor-react";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import styles from "./app.module.css";
import type { Footprint } from "./contract.ts";
import type { Office } from "./data.ts";
import { messages } from "./messages.ts";

type Kind = "channel" | "agent" | "dm" | "notes";
type Props = {
	readonly office: Office;
	readonly kind: Kind;
	readonly id: string;
	readonly name: string;
	/** After it is gone. */
	readonly onRemoved?: () => void;
};

export function DataActions({ office, kind, id, name, onRemoved }: Props) {
	const { t } = useMessages(messages);
	const read = office.held?.can.read;
	const manage = office.held?.can.manage;
	const action = useAction(office.held);
	const [goes, setGoes] = useState<Footprint>();
	const [saved, setSaved] = useState<string>();
	const dialog = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		if (goes !== undefined && dialog.current?.open === false) dialog.current.showModal();
	}, [goes]);
	// What was said of one thing is not shown beside another.
	// biome-ignore lint/correctness/useExhaustiveDependencies: a change of target clears.
	useEffect(() => {
		setGoes(undefined);
		setSaved(undefined);
	}, [kind, id]);
	const lines =
		goes === undefined
			? []
			: (["messages", "threads", "conversations", "files", "inbox", "grants", "channels"] as const).filter(
					(key) => goes[key] > 0,
				);
	return (
		<div data-slack-data={kind}>
			<div className={styles.buttons}>
				{kind === "agent" || read === undefined ? null : (
					<Button
						hierarchy="tertiary"
						onClick={() =>
							action.run(async (ctx) => {
								const out = await read.export({ kind, id, name }, ctx);
								setSaved(t("exportedTo", out.folder));
							})
						}
					>
						{t("export")}
					</Button>
				)}
				{kind === "notes" || manage === undefined || read === undefined ? null : (
					<Button
						hierarchy="tertiary"
						onClick={() =>
							action.run(async (ctx) => {
								setGoes(await read.footprint({ kind, id }, ctx));
							})
						}
					>
						{t("deleteEllipsis")}
					</Button>
				)}
			</div>
			{saved === undefined ? null : (
				<output className={styles.note} data-slack-exported="">
					{saved}
				</output>
			)}
			<ErrorLine text={action.error} />
			{goes === undefined ? null : (
				<dialog
					aria-label={t("deleteTitle", name)}
					className={styles.dialog}
					data-slack-delete=""
					onClose={() => setGoes(undefined)}
					ref={dialog}
				>
					<h2 className={styles.title}>{t("deleteTitle", name)}</h2>
					<ul>
						{lines.map((key) => (
							<li key={key}>{t(`goes_${key}`, goes[key])}</li>
						))}
					</ul>
					<p>{t(kind === "agent" ? "goesAgent" : "goesForGood")}</p>
					<div className={styles.formEnd}>
						<Button autoFocus hierarchy="tertiary" onClick={() => dialog.current?.close()}>
							{t("cancel")}
						</Button>
						<Button
							data-slack-delete-confirm=""
							onClick={() =>
								action.run(async (ctx) => {
									await manage?.remove({ kind, id }, ctx);
									setGoes(undefined);
									onRemoved?.();
								})
							}
						>
							{t("delete")}
						</Button>
					</div>
				</dialog>
			)}
		</div>
	);
}
