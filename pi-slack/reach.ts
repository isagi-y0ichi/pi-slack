// What a session the plugin opened may call. Pure, and closed: a name nothing here knows is refused. Hiding a tool only
// stops it being offered; this is what stops a call, whatever the session still shows or an agent made for itself.

import { toolOfAgent } from "@earendil-works/pi-roam/v1";
import { gatedKind } from "./gated.ts";
import { ENVIRONMENT } from "./grants.ts";

export type Reach =
	/** Always: the plugin's own tools and what keeps a conversation going. */
	| { readonly kind: "open" }
	/** Only with a grant of a thing of one of `of`; `every`: all that are shown there, since a name doesn't say which. */
	| { readonly kind: "granted"; readonly of: readonly string[]; readonly every: boolean }
	/** Never: it changes tools, roles, places or what an agent is told. */
	| { readonly kind: "never" };

const open: Reach = { kind: "open" };
const never: Reach = { kind: "never" };
const granted = (of: readonly string[], every = false): Reach => ({ kind: "granted", of, every });

/**
 * The plugin's own (each checks its caller itself), a subagent's `reply` and the context handoff: Pi's own tools of
 * those names.
 */
const OWN: ReadonlySet<string> = new Set(["attached_files", "read_attached_file", "delegate", "reply", "handoff"]);

/** Documents and boards an agent writes in its own session: words and drawings, nothing that runs. */
const CONTENT: ReadonlySet<string> = new Set(["pi.canvas.board", "pi.markdown-documents.document"]);

/** A kind's tools that make or change the things that give tools. */
const MANAGES: ReadonlySet<string> = new Set(["make", "config", "switch", "configure"]);

/** The places and things tools that only look, show or ask a person a question. */
const PLACES: ReadonlySet<string> = new Set(["things", "workspaces", "open", "ask", "requests", "withdraw"]);

const PLACES_NAME = "pi__things__workspace__";

export function reachOf(tool: string): Reach {
	if (OWN.has(tool)) return open;
	if (tool === "codemode") return granted(["pi.harness.codemode"]);
	if (gatedKind(tool) !== undefined && !tool.startsWith("pi__")) return granted(["pi.tools.coding"]);
	if (tool.startsWith("mcp__")) return granted(["pi.mcp.server", "pi.mcp.files"], true);
	// The environments plugin decides which environment; here only that one was granted at all.
	if (tool.startsWith("env_")) return granted([ENVIRONMENT]);
	if (tool.startsWith(PLACES_NAME))
		return PLACES.has(tool.slice(PLACES_NAME.length)) ? granted(["pi.harness.places"]) : never;
	const named = toolOfAgent(tool);
	if (named === undefined) return never;
	if (CONTENT.has(named.name)) return open;
	if (MANAGES.has(named.verb)) return never;
	return granted([named.name]);
}
