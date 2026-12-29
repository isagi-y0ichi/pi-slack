// Who may run a call. Pure. An environment's rule and the tool's grant combine by the STRICTER of the two
// (off, then ask first, then allowed). This differs from grants among tools, where the most specific wins.

export type Mode = "allow" | "ask" | "off";
export type Effect = "read" | "change";

const STRICT: Record<Mode, number> = { allow: 0, ask: 1, off: 2 };

export const stricter = (a: Mode, b: Mode): Mode => (STRICT[a] >= STRICT[b] ? a : b);

/** Production changes are never just allowed, whatever is stored. */
export function ruleFor(
	env: { readonly production: boolean; readonly read: Mode; readonly change: Mode },
	effect: Effect,
): Mode {
	// An effect nobody declared counts as change.
	if (effect === "read") return env.read;
	return env.production ? stricter(env.change, "ask") : env.change;
}

/**
 * What a call does: a connector's `read` holds only for what it sends. Any method but GET and HEAD, or a header that
 * asks the service to take it for another method, makes it a change.
 */
export const effectOf = (
	declared: Effect | undefined,
	method: string,
	headers: Readonly<Record<string, string>> = {},
): Effect =>
	declared === "read" &&
	/^(GET|HEAD)$/.test(method) &&
	!Object.keys(headers).some((name) => /method-override|^x-http-method$|^x-method$/i.test(name))
		? "read"
		: "change";

export const decide = (
	env: { readonly production: boolean; readonly read: Mode; readonly change: Mode },
	effect: Effect | undefined,
	grant: Mode,
): Mode => stricter(ruleFor(env, effect === "read" ? "read" : "change"), grant);
