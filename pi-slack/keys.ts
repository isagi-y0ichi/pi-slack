// Which key sends a composer's words. Pure.

/** Enter sends; Shift+Enter is a new line, and so is Enter on a touch keyboard. */
export const sends = (
	event: { readonly key: string; readonly shiftKey: boolean; readonly nativeEvent: { readonly isComposing: boolean } },
	touch: boolean,
) => event.key === "Enter" && !event.shiftKey && !touch && !event.nativeEvent.isComposing;

/** The keys the app answers to. The handlers read them from here, and so does the Help page. */
export const KEYS = {
	send: ["Enter"],
	newline: ["Shift", "Enter"],
	pick: ["Tab", "Enter"],
	next: ["ArrowDown"],
	previous: ["ArrowUp"],
	close: ["Escape"],
	/** With Ctrl or ⌘. */
	pane: ["."],
} as const;

export type KeyName = keyof typeof KEYS;

const NAMES: Record<string, string> = { ArrowDown: "↓", ArrowUp: "↑", Escape: "Esc" };

/** A shortcut as a person reads it. */
export const keyLabel = (name: KeyName) =>
	name === "pane"
		? `Ctrl or ⌘ + ${KEYS.pane[0]}`
		: KEYS[name].map((key) => NAMES[key] ?? key).join(name === "pick" ? " or " : " + ");
