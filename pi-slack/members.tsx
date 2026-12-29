// The dialog that adds agents to a channel.
import { Button } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import styles from "./app.module.css";
import { AgentPicker } from "./combobox.tsx";
import type { AgentRow } from "./contract.ts";
import { messages } from "./messages.ts";

export function AddMembers({
	agents,
	onAdd,
	onClose,
}: {
	/** The agents that are not members. */
	readonly agents: readonly AgentRow[];
	readonly onAdd: (members: AgentRow["id"][]) => void;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const dialog = useRef<HTMLDialogElement>(null);
	const [chosen, setChosen] = useState<readonly string[]>([]);
	useEffect(() => {
		dialog.current?.showModal();
		dialog.current?.querySelector("input")?.focus();
	}, []);
	return (
		<dialog
			aria-label={t("addMembers")}
			className={styles.dialog}
			data-slack-picker=""
			onClose={onClose}
			ref={dialog}
		>
			<h2 className={styles.title}>{t("addMembers")}</h2>
			{agents.length === 0 ? (
				<p className={styles.empty}>{t("allAdded")}</p>
			) : (
				<div className={styles.pickerRoom}>
					<AgentPicker
						choices={agents}
						label={t("searchAgents")}
						onChange={setChosen}
						selected={chosen}
						startOpen
					/>
				</div>
			)}
			<div className={styles.formEnd}>
				<Button hierarchy="tertiary" onClick={() => dialog.current?.close()}>
					{t("cancel")}
				</Button>
				<Button
					disabled={chosen.length === 0}
					onClick={() => onAdd(agents.filter((agent) => chosen.includes(agent.id)).map((agent) => agent.id))}
				>
					{t("addCount", chosen.length)}
				</Button>
			</div>
		</dialog>
	);
}
