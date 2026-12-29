// Mentions: `@handle` in a message's prose. Code (inline or fenced) and email addresses mention nobody. Pure.

export const HANDLE_PATTERN = "^[a-z0-9]([a-z0-9-]*[a-z0-9])?$";

/** Who `@admin` names: the channel's admin of the moment. No agent may take it as its handle. */
export const ADMIN_ALIAS = "admin";

/** The most agents one message starts. */
export const MENTIONS_MAX = 4;

/** `text` without its fenced blocks and inline code; an unclosed one runs to the end. */
export function prose(text: string): string {
	return text.replace(/```[\s\S]*?(```|$)/g, " ").replace(/`[^`\n]*`/g, " ");
}

/** The handles `text` mentions, in order, each once. */
export function mentionedHandles(text: string): string[] {
	const found = prose(text).matchAll(/(?<![\w@./+-])@([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)(?![\w@]|\.\w)/g);
	return [...new Set([...found].map((match) => match[1]!))];
}
