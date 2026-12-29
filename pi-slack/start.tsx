// Getting started: the checklist of a new Pi, what an empty channel lacks, and the starter agents. Every tick comes
// from what is really there.
import { Button } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import styles from "./app.module.css";
import { Avatar } from "./avatar-view.tsx";
import type { Member } from "./contract.ts";
import { type Office, rulesOf, useTools } from "./data.ts";
import { messages } from "./messages.ts";
import { STARTERS } from "./starters.ts";

export type Step = {
	readonly id: string;
	readonly label: string;
	readonly done: boolean;
	/** The one word on the button, and what it does in full for a screen reader. */
	readonly verb: string;
	readonly button: string;
	/** Absent: not to be done yet, or not by this person. */
	readonly go: (() => void) | undefined;
};

export function Steps({
	title,
	steps,
	onDismiss,
}: {
	readonly title: string;
	readonly steps: readonly Step[];
	readonly onDismiss?: () => void;
}) {
	const { t } = useMessages(messages);
	// One next step stands out; the others wait their turn.
	const next = steps.find((step) => !step.done && step.go !== undefined)?.id;
	return (
		<section aria-label={title} className={styles.steps} data-slack-steps="">
			<header>
				<h2>{title}</h2>
				{onDismiss === undefined ? null : (
					<button className={styles.link} data-slack-dismiss="" onClick={onDismiss} type="button">
						{t("dismiss")}
					</button>
				)}
			</header>
			<ol>
				{steps.map((step) => (
					<li data-done={step.done ? "" : undefined} data-slack-step={step.id} key={step.id}>
						<span aria-hidden="true" className={styles.tick}>
							{step.done ? "✓" : ""}
						</span>
						<span>
							{step.label}
							<span className={styles.srOnly}> {t(step.done ? "stepDone" : "stepOpen")}</span>
						</span>
						{step.done ? null : (
							<Button
								aria-label={step.button}
								disabled={step.go === undefined}
								hierarchy={step.id === next ? "primary" : "secondary"}
								onClick={step.go}
							>
								{step.verb}
							</Button>
						)}
					</li>
				))}
			</ol>
		</section>
	);
}

export type AddStarter = (member: Member, done: () => void) => void;

/** The kinds that let an agent run commands or touch files. */
const POWERS = (kind: string) => kind === "pi.tools.coding" || kind.startsWith("pi.terminals.");

export function Starters({
	office,
	onAdd,
	pi,
}: {
	readonly office: Office;
	readonly onAdd: AddStarter | undefined;
	readonly pi: WorkspaceId;
}) {
	const { t } = useMessages(messages);
	// A starter is granted nothing. What everyone on this Pi already reaches, it would too: say so.
	const shared = useTools(pi)
		.filter((tool) => POWERS(tool.kind) && rulesOf(tool, office.grants, pi).some((rule) => rule.level === "global"))
		.map((tool) => tool.name);
	const left = STARTERS.filter((each) => !office.agents.some((agent) => agent.handle === each.handle));
	if (onAdd === undefined || left.length === 0) return null;
	return (
		<section aria-label={t("starters")} className={styles.starters} data-slack-starters="">
			<h2>{t("starters")}</h2>
			<p className={styles.note}>{t("startersNote")}</p>
			{shared.length === 0 ? null : (
				<p className={styles.warning} data-slack-shared="">
					⚠ {t("startersShared", shared.join(", "))}
				</p>
			)}
			{left.map((each) => (
				<div className={styles.starter} data-slack-starter={each.handle} key={each.handle}>
					<Avatar handle={each.handle} />
					<span className={styles.grow}>
						<strong>@{each.handle}</strong> · {each.role}
						<span className={styles.starterText}>{each.instructions}</span>
					</span>
					<Button hierarchy="secondary" onClick={() => onAdd(each, () => {})}>
						{t("add")}
					</Button>
				</div>
			))}
		</section>
	);
}
