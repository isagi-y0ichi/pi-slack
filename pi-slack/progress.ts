// The words for what a run is doing now.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { visible } from "./args.ts";
import type { Doing } from "./contract-live.ts";
import { messages } from "./messages.ts";

const WORDS = {
	read: "doingRead",
	write: "doingWrite",
	edit: "doingEdit",
	command: "doingCommand",
	terminal: "doingTerminal",
	service: "doingService",
	attached: "doingAttached",
	delegate: "doingDelegate",
	tool: "doingTool",
} as const;

/** `""`: nothing to say. An open approval comes first. */
export function useProgress() {
	const { t } = useMessages(messages);
	return (doing: Doing | null | undefined, asking: boolean, working: boolean): string => {
		if (asking) return t("doingApproval");
		if (!working || doing === null || doing === undefined) return "";
		const word = WORDS[doing.act as keyof typeof WORDS] ?? "doingTool";
		return t(word, visible(doing.target));
	};
}
