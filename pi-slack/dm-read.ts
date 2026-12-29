// What can be searched of a direct message: the person's own words and the agent's, read from the conversation as that
// person at each search. Nothing is copied: a removed message is gone from search with it, and no one else reaches it.
import type { Ctx, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";

type Stored = {
	readonly id: number;
	readonly kind?: string;
	readonly data?: {
		readonly author?: { readonly kind: string; readonly name?: string; readonly person?: string };
		readonly mentions?: readonly { readonly type?: string; readonly blocks: number }[];
		readonly chat?: unknown;
	};
	readonly model?: readonly {
		readonly role: string;
		readonly timestamp: number;
		readonly content?: readonly { readonly type: string; readonly text?: string }[] | string;
	}[];
};

export type Spoken = {
	/** Sorts with the ids of channel messages and notes: by time, then by place in the conversation. */
	readonly id: string;
	readonly at: number;
	/** `undefined`: the agent. */
	readonly by: { readonly name: string; readonly person: string } | undefined;
	readonly text: string;
	readonly file: boolean;
};

const sortable = (at: number, entry: number) => {
	const time = at.toString(16).padStart(12, "0");
	return `${time.slice(0, 8)}-${time.slice(8)}-7000-8000-${entry.toString(16).padStart(12, "0")}`;
};

/** One entry as words someone said; `undefined`: a tool's, a note to the model, or nothing to read. */
export function spoken(entry: Stored): Spoken | undefined {
	const message = entry.model?.[0];
	if (message === undefined || !Array.isArray(message.content)) return undefined;
	const person = entry.kind === "pi.harness.input" && entry.data?.author?.kind === "person";
	if (!person && message.role !== "assistant") return undefined;
	let parts = message.content;
	if (person) {
		// The sender block (and a chat digest) come first, what mentions expanded to last: neither was typed.
		const blocks = (entry.data?.mentions ?? []).reduce((sum, mention) => sum + mention.blocks, 0);
		parts = parts.slice(entry.data?.chat === undefined ? 1 : 2, parts.length - blocks);
	}
	const text = parts.flatMap((part) => (part.type === "text" && part.text ? [part.text] : [])).join("\n");
	const file = person && (entry.data?.mentions ?? []).some((mention) => mention.type === "pi.files.file");
	if (text === "" && !file) return undefined;
	const by = person ? { name: entry.data!.author!.name ?? "?", person: entry.data!.author!.person ?? "" } : undefined;
	return { id: sortable(message.timestamp, entry.id), at: message.timestamp, by, text, file };
}

/** A reader of `session`'s main conversation as the caller of `ctx`, newest first, a page a call. */
export async function reader(ctx: Ctx<PiRoamPrincipal>, session: string) {
	const conversation = await ctx.get(AgentConversation, { session: session as never, conversation: "1" as never });
	const { entries } = conversation as unknown as {
		entries: (query: object, ctx: Ctx<PiRoamPrincipal>) => Promise<{ items: Stored[]; more: boolean }>;
	};
	let max: number | undefined;
	return async (): Promise<{ readonly said: Spoken[]; readonly more: boolean }> => {
		const found = await entries({ limit: 100, order: "descending", ...(max && { maxEntry: max }) }, ctx);
		const oldest = Math.min(...found.items.map((entry) => entry.id));
		max = oldest - 1;
		const said = [...found.items].sort((a, b) => b.id - a.id).flatMap((entry) => spoken(entry) ?? []);
		return { said, more: found.more && oldest > 1 };
	};
}
