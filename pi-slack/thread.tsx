import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { SessionComposer, Transcript, TranscriptDock } from "@earendil-works/pi-roam/v1/web/transcript";
import styles from "./app.module.css";
import { LoadState } from "./load-state.tsx";

export function Conversation({
	session,
	reveal,
}: {
	readonly session: SessionId;
	/** An entry to open the transcript at. */
	readonly reveal?: number | undefined;
}) {
	const answer = useMainConversation(session);
	const main = answer.kind === "ready" ? answer.main : undefined;
	return (
		<div className={styles.pane} data-slack-conversation="">
			{main === undefined ? (
				<LoadState
					error={answer.kind === "loading" || answer.kind === "ready" ? undefined : ""}
					key={answer.kind}
				/>
			) : null}
			<Transcript conversation={main} revealEntry={reveal as never} session={session} />
			<TranscriptDock>
				{main === undefined ? null : <SessionComposer conversation={main} key={main} session={session} />}
			</TranscriptDock>
		</div>
	);
}
