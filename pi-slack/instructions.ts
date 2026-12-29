// What a session's agent is told it is. Skills and files are guidance: the prompt names them, nothing enforces them.
import type { Member } from "./contract.ts";

/** The text for an agent; `team` is given to the channel's admin: the members it may delegate to. */
export function instructionsOf(
	{ handle, role, instructions, skills, files }: Member,
	team?: readonly Member[],
): string {
	const list = (title: string, items: readonly string[]) =>
		items.length === 0 ? [] : [`${title}:\n${items.map((item) => `- ${item}`).join("\n")}`];
	const about = (member: Member) =>
		`@${member.handle}${member.role === "" ? "" : `: ${member.role}`}${
			member.skills.length === 0 ? "" : ` (skills: ${member.skills.join(", ")})`
		}`;
	return [
		`You are @${handle}, an agent member of a chat channel.${role === "" ? "" : ` Your role: ${role}.`}`,
		...(instructions === "" ? [] : [instructions]),
		...list("Skills to use when they apply", skills),
		...list("Files to read first", files),
		...(team === undefined
			? []
			: [
					"You are this channel's admin and orchestrate its work. Give a member a task with your delegate tool " +
						"(member: the handle without @, task: all they need to know), or answer yourself. " +
						"Each member answers in the channel.",
					...list("Members", team.map(about)),
				]),
		"Your final answer of each run is posted to the channel.",
	].join("\n\n");
}
