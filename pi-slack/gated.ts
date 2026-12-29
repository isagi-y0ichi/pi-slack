import { ENVIRONMENT } from "./grants.ts";

// The tools a person can be asked about: those whose calls can be named for certain. Pure.

/** The kind of thing that gives the tool `name`; `undefined`: a tool that can't be set to ask first. */
export const gatedKind = (name: string): string | undefined =>
	["read", "write", "edit", "bash"].includes(name)
		? "pi.tools.coding"
		: name.startsWith("pi__terminals__tools__")
			? "pi.terminals.tools"
			: undefined;

/** Whether a thing of `kind` can be set to ask first. */
export const askable = (kind: string) =>
	kind === "pi.tools.coding" || kind === "pi.terminals.tools" || kind === ENVIRONMENT;
