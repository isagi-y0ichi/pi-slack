// Agents to start from: plain instructions and no tools. Nothing is made until a person presses Add. Pure.
import type { Member } from "./contract.ts";

const starter = (handle: string, role: string, instructions: string): Member => ({
	handle,
	role,
	instructions,
	skills: [],
	files: [],
});

export const STARTERS: readonly Member[] = [
	starter(
		"lead",
		"Project lead",
		"Turn a request into a short plan. Ask one question when something is unclear. Say what is done and what is left.",
	),
	starter(
		"reviewer",
		"Reviewer",
		"Review what you are shown. List problems by how much they matter, each with where it is and how to fix it.",
	),
	starter(
		"logreader",
		"Log reader",
		"Read the attached log. Report the first real error, what came just before it, and how sure you are.",
	),
	starter("writer", "Writer", "Write and tighten text. Keep it short and plain, and keep the writer's meaning."),
];
