// Help, inside the app. The filters and keys it lists are the ones the code reads.
import { Button } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import styles from "./app.module.css";
import { KEYS, type KeyName, keyLabel } from "./keys.ts";
import { messages } from "./messages.ts";
import { EXAMPLES, MODIFIERS } from "./search-query.ts";

const FILTERS = {
	from: "filterFrom",
	in: "filterIn",
	before: "filterBefore",
	after: "filterAfter",
	on: "filterOn",
	has: "filterHas",
	is: "filterIs",
	env: "filterEnv",
} as const satisfies Record<(typeof MODIFIERS)[number], string>;

const SHORTCUTS = {
	send: "keySend",
	newline: "keyNewline",
	pick: "keyPick",
	next: "keyNext",
	previous: "keyPrevious",
	close: "keyClose",
	pane: "keyPane",
} as const satisfies Record<KeyName, string>;

const TOPICS = [
	["helpTagging", "helpTaggingText"],
	["helpThreads", "helpThreadsText"],
	["helpApprovals", "helpApprovalsText"],
	["helpEnvironments", "helpEnvironmentsText"],
	["helpPrivacy", "helpPrivacyText"],
] as const;

export type Density = "comfortable" | "compact";

export function HelpPage({
	density,
	onDensity,
	onStart,
	onName,
}: {
	readonly density: Density;
	readonly onDensity: (density: Density) => void;
	readonly onStart: () => void;
	/** Opens Pi Roam's own page of the reader; absent: their name is their own already. */
	readonly onName: (() => void) | undefined;
}) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.page} data-slack-help="">
			<div className={styles.helpBar}>
				<Button data-slack-start="" hierarchy="secondary" onClick={onStart}>
					{t("showStart")}
				</Button>
				{onName === undefined ? null : (
					<Button hierarchy="secondary" onClick={onName}>
						{t("changeName")}
					</Button>
				)}
				<label className={styles.helpDensity}>
					{t("density")}
					<select
						className={styles.select}
						data-slack-density=""
						onChange={(event) => onDensity(event.target.value as Density)}
						value={density}
					>
						<option value="comfortable">{t("comfortable")}</option>
						<option value="compact">{t("compact")}</option>
					</select>
				</label>
			</div>
			{TOPICS.map(([title, text]) => (
				<section key={title}>
					<h2>{t(title)}</h2>
					<p>{t(text)}</p>
				</section>
			))}
			<section>
				<h2>{t("helpSearch")}</h2>
				<dl className={styles.helpList} data-slack-help-filters="">
					{MODIFIERS.map((modifier) => (
						<div key={modifier}>
							<dt>
								<code>{EXAMPLES[modifier]}</code>
							</dt>
							<dd>{t(FILTERS[modifier])}</dd>
						</div>
					))}
				</dl>
				<p>{t("helpSearchMore")}</p>
			</section>
			<section>
				<h2>{t("helpKeys")}</h2>
				<dl className={styles.helpList} data-slack-help-keys="">
					{(Object.keys(KEYS) as KeyName[]).map((name) => (
						<div key={name}>
							<dt>
								<kbd>{keyLabel(name)}</kbd>
							</dt>
							<dd>{t(SHORTCUTS[name])}</dd>
						</div>
					))}
				</dl>
			</section>
		</div>
	);
}
