// The sessions the plugin opens: threads and direct messages. Server code: what an agent gets there is decided by
// hiding the tools it has no grant for, before its first input and again at every change. The session's agents are
// Editor there, and hiding and showing need Admin, so they cannot undo it.
import {
	BACKGROUND_CONTEXT,
	type Ctx,
	type PersonId,
	type PiRoamPrincipal,
	sessionOf,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { makeWorkspace, type ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import {
	AgentConversation,
	SessionControl,
	SessionDefaultsKind,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import { type AgentRow, type Grant, OrchestratorKind, ThreadKind, type ThreadSummary } from "./contract.ts";
import { defaultRules, granted, isTool } from "./grants.ts";
import { instructionsOf } from "./instructions.ts";
import { type ChannelRow, type Counted, type Opened, SlackStore } from "./store.ts";

export type Runtime = { readonly value: ServerRuntime };

/**
 * Runs `run` as the server, to its end: not under the caller's context, so a page that leaves or reloads does not cut
 * work off half done.
 */
export function asServer<T>(
	runtime: Runtime,
	_ctx: Ctx<PiRoamPrincipal>,
	run: (root: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return runtime.value.host.root(async (root) => run(root as unknown as Ctx<PiRoamPrincipal>), BACKGROUND_CONTEXT);
}

const storeOf = (root: Ctx<PiRoamPrincipal>) => root.get(SlackStore, {});

export async function piId(root: Ctx<PiRoamPrincipal>): Promise<WorkspaceId> {
	const things = await root.get(Things, {});
	const pi = (await things.pi({}, root)) as unknown;
	return (typeof pi === "string" ? pi : (pi as { workspace: WorkspaceId }).workspace) as WorkspaceId;
}

/** The tools that come down to `workspace`. */
export async function toolRows(root: Ctx<PiRoamPrincipal>, workspace: WorkspaceId) {
	const things = await root.get(ThingsList, { workspace, kind: "" as never, from: "" });
	const list = await until(things.list, () => true, root);
	return list.rows.filter((row) => row.from !== null && row.from !== workspace && isTool(row));
}

async function instructionsFor(root: Ctx<PiRoamPrincipal>, opened: Opened): Promise<string> {
	const store = await storeOf(root);
	const agents = await store.allAgents({}, root);
	const agent = agents.find((each) => each.id === opened.member);
	if (agent === undefined) return "This agent was removed. Say so and stop.";
	if (!opened.admin) return instructionsOf(agent);
	const channel = await store.channelOf({ channel: opened.channel }, root);
	const team = agents.filter((each) => each.id !== agent.id && channel?.roster.members.includes(each.id) === true);
	return instructionsOf(agent, team);
}

/** Who the agent of `opened` is now. */
export function whoOf(opened: Opened, channel: ChannelRow | undefined) {
	const member = channel?.roster.members.some((id) => id === opened.member) === true;
	return {
		channel: opened.channel === "" ? null : opened.channel,
		member: opened.member,
		isMember: member,
		isAdmin: member && channel?.roster.admin === opened.member,
	};
}

/** Hides the tools the session's agent has no grant for and shows again those the plugin hid that it now has. */
async function applyGrants(root: Ctx<PiRoamPrincipal>, opened: Opened): Promise<Opened> {
	const store = await storeOf(root);
	const workspace = opened.session as WorkspaceId;
	const pi = await piId(root);
	const grants = new Map<string, Grant["rules"]>(
		(await store.allGrants({}, root)).map((grant) => [grant.thing, grant.rules]),
	);
	const channel = (await store.channelOf({ channel: opened.channel }, root)) ?? undefined;
	const who = whoOf(opened, channel);
	const place = withTicks(await root.get(Workspace, { workspace }), "hide");
	if (place === undefined) throw new Error("slack: the server may not hide in the session");
	const allows = (row: { thing: string; kind: string; from: string | null }) =>
		granted(grants.get(row.thing) ?? defaultRules(row.kind, row.from!, pi), who) !== null;
	const hidden = new Set(opened.hidden);
	const quieted = new Set<string>();
	for (const row of await toolRows(root, workspace)) {
		if (allows(row)) continue;
		quieted.add(row.kind);
		// Written also when it already reads hidden: a switch of its own keeps it so.
		await place.hideThing({ thing: row.thing, shown: false }, root);
		hidden.add(row.thing);
	}
	// Read again: hiding one of a kind may have hidden others of it.
	for (const row of await toolRows(root, workspace)) {
		if (!row.hidden || !allows(row)) continue;
		if (!hidden.has(row.thing) && !quieted.has(row.kind) && !grants.has(row.thing)) continue;
		try {
			await place.hideThing({ thing: row.thing, shown: true }, root);
			hidden.delete(row.thing);
		} catch (error) {
			console.warn(`slack: ${row.name} stays off in a session: ${String(error)}`);
		}
	}
	return { ...opened, hidden: [...hidden] };
}

/** Every session the plugin opened, newest first, a page at a time to the last. */
async function* everyOpened(store: Awaited<ReturnType<typeof storeOf>>, root: Ctx<PiRoamPrincipal>) {
	for (let before = "~"; ; ) {
		const page = await store.openedPage({ before }, root);
		yield* page.rows;
		const last = page.rows.at(-1);
		if (!page.more || last === undefined) return;
		before = last.session;
	}
}

/** Whether `session` holds the mark of a thread or direct message the plugin opened: its replies thing. */
export async function marked(root: Ctx<PiRoamPrincipal>, session: WorkspaceId): Promise<boolean> {
	const things = await root.get(ThingsList, { workspace: session, kind: ThreadKind.name as never, from: "" });
	const list = await until(things.list, () => true, root);
	// Its own things come without a `from`.
	return list.rows.some((row) => row.from === null);
}

/**
 * Whether Pi answers that nothing is at `session`: its own workspace, which the server may list whenever it exists. Any
 * other answer, or failure, means it is there.
 */
async function gone(root: Ctx<PiRoamPrincipal>, session: WorkspaceId): Promise<boolean> {
	return marked(root, session).then(
		() => false,
		(error) => String(error).includes("things: nothing given here"),
	);
}

/**
 * Brings open sessions up to the grants and rosters of now; `channel` limits it to one channel's. Answers how many
 * could not be.
 */
export async function resync(root: Ctx<PiRoamPrincipal>, channel?: string): Promise<number> {
	const store = await storeOf(root);
	const channels = await store.channels({}, root);
	let failed = 0;
	for await (const before of everyOpened(store, root)) {
		if (channel !== undefined && before.channel !== channel) continue;
		try {
			const row = channels.find((each) => each.channel === before.channel);
			const opened = { ...before, admin: before.admin && whoOf(before, row).isAdmin };
			await store.updateOpened(await applyGrants(root, opened), root);
			const thing = await root.get(InstructionsKind.contract, {
				workspace: opened.session as WorkspaceId,
				thing: opened.instructions as never,
			});
			const edit = withTicks(thing, "edit" as never) as unknown as
				| { set: (args: { text: string }, ctx: Ctx<PiRoamPrincipal>) => Promise<unknown> }
				| undefined;
			await edit?.set({ text: await instructionsFor(root, opened) }, root);
		} catch (error) {
			// A session that is no longer there has nothing to bring up to date and can run nothing: left alone, its row
			// kept. Any other failure is said and counted; the gate judges its calls by today's grants either way.
			if (await gone(root, before.session as WorkspaceId)) continue;
			console.warn(`slack: a session not brought up to date: ${String(error)}`);
			failed++;
		}
	}
	return failed;
}

/**
 * The model a session made in `workspace` is given when its defaults name none: the first offered there, as a
 * person's new session takes. `undefined`: the defaults have one, or none is connected.
 */
async function fallbackModel(root: Ctx<PiRoamPrincipal>, workspace: WorkspaceId) {
	try {
		const list = await root.get(ThingsList, { workspace, kind: SessionDefaultsKind.name as never, from: "" });
		const row = (await until(list.list, () => true, root)).rows.filter((each) => !each.hidden).at(-1);
		if (row !== undefined) {
			const thing = await root.get(SessionDefaultsKind.contract, { workspace, thing: row.thing as never });
			const read = withTicks(thing, "read");
			if (read !== undefined && (await until(read.defaults, () => true, root)).model !== null) return undefined;
		}
		const models = await root.get(SessionModels, { workspace, agents: "new" });
		await until(models.complete, (complete) => complete, root);
		const offered = withTicks(models, "worker");
		const found = (await offered?.list({}, root))?.findLast((each) => each.models.length > 0);
		const info = found?.models[0];
		if (found === undefined || info === undefined) return undefined;
		return { provider: found.provider, model: info.model, thinking: "medium" as const };
	} catch (error) {
		console.warn(`slack: no model chosen for a new session: ${String(error)}`);
		return undefined;
	}
}

/**
 * What `session`'s main conversation holds: the inputs and the agent's final answers. Counted on from the last
 * counted entry; counted again from the first when that entry is no longer the one that was counted.
 */
export async function summarize(
	root: Ctx<PiRoamPrincipal>,
	session: string,
	handle: string,
	persons: Set<string> = new Set(),
): Promise<ThreadSummary> {
	const store = await storeOf(root);
	const conversation = await root.get(AgentConversation, {
		session: session as never,
		conversation: "1" as never,
	});
	const entries = (
		conversation as unknown as {
			entries: (query: object, ctx: Ctx<PiRoamPrincipal>) => Promise<{ items: Entry[]; more: boolean }>;
		}
	).entries;
	const page = (from: number) => entries({ limit: 100, order: "ascending", minEntry: from }, root);
	const none = { entry: 0, stamp: 0, count: 0, first: 0, last: 0, people: [], persons: [] };
	let held: Counted = (await store.counted({ session }, root)) ?? none;
	let found = await page(Math.max(held.entry, 1));
	if (held.entry > 0) {
		const same = found.items.find((entry) => entry.id === held.entry);
		if (same === undefined || (same.model?.[0]?.timestamp ?? 0) !== held.stamp) {
			held = none;
			found = await page(1);
		}
	}
	// In the order they first wrote.
	const people = new Map(held.people.map((each) => [`${each.kind}:${each.name}`, each]));
	const took = new Set(held.persons);
	let { entry: at, stamp, count, first, last } = held;
	for (;;) {
		for (const entry of [...found.items].sort((a, b) => a.id - b.id)) {
			if (entry.id <= at) continue;
			at = entry.id;
			stamp = entry.model?.[0]?.timestamp ?? 0;
			const message = entry.model?.[0];
			if (message === undefined) continue;
			const author = entry.data?.author;
			if (author?.kind === "person" && author.person !== undefined) took.add(author.person);
			const answer =
				message.role === "assistant" &&
				message.stopReason !== "toolUse" &&
				message.content?.some((part) => part.type === "text" && part.text !== "");
			if (entry.kind !== "pi.harness.input" && !answer) continue;
			const who = answer
				? { kind: "agent", name: handle }
				: { kind: author?.kind === "person" ? "person" : "agent", name: author?.name ?? "?" };
			people.set(`${who.kind}:${who.name}`, who);
			count++;
			first = first === 0 ? message.timestamp : Math.min(first, message.timestamp);
			last = Math.max(last, message.timestamp);
		}
		if (!found.more || found.items.length === 0) break;
		found = await page(at + 1);
	}
	const counted = { entry: at, stamp, count, first, last, people: [...people.values()], persons: [...took] };
	if (at !== held.entry) await store.putCounted({ session, counted }, root);
	for (const person of took) persons.add(person);
	return { session, count, first, last, people: counted.people };
}

type Entry = {
	readonly id: number;
	readonly kind?: string;
	readonly data?: { readonly author?: { readonly kind: string; readonly name?: string; readonly person?: string } };
	readonly model?: readonly {
		readonly role: string;
		readonly timestamp: number;
		readonly stopReason?: string;
		readonly content?: readonly { readonly type: string; readonly text?: string }[];
	}[];
};

export type Open = {
	readonly channel: WorkspaceId | null;
	readonly agent: AgentRow;
	readonly person: PersonId;
	readonly origin: string;
	readonly delegated: boolean;
};

/** Makes the session of a thread or direct message, restricted before anything is said to its agent. */
export async function openSession(root: Ctx<PiRoamPrincipal>, open: Open, key = ""): Promise<Opened> {
	const store = await storeOf(root);
	const things = await root.get(Things, {});
	const channel = open.channel ?? "";
	const row = (await store.channelOf({ channel }, root)) ?? undefined;
	const parent = open.channel ?? (await piId(root));
	const model = await fallbackModel(root, parent);
	const { workspace } = await makeWorkspace(
		things,
		SessionWorkspace,
		{
			workspace: parent,
			name: open.channel === null ? `DM @${open.agent.handle}` : open.agent.handle,
			input: { ...(open.channel === null ? { shared: false } : {}), ...(model === undefined ? {} : { model }) },
			by: { kind: "person", person: open.person },
		},
		root,
	);
	const place = withTicks(await root.get(Workspace, { workspace }), "make");
	if (place === undefined) throw new Error("slack: the server may not set up the session");
	const admin = !open.delegated && row?.roster.admin === open.agent.id;
	let opened: Opened = {
		session: sessionOf(workspace),
		channel,
		member: open.agent.id,
		handle: open.agent.handle,
		person: open.person,
		origin: open.origin,
		admin,
		delegated: open.delegated,
		instructions: "",
		hidden: [],
		posted: 0,
	};
	const { thing } = await place.makeThing(
		{ kind: InstructionsKind.name, name: "Agent role", input: { text: await instructionsFor(root, opened) } },
		root,
	);
	opened = { ...opened, instructions: thing };
	await place.makeThing({ kind: ThreadKind.name, name: "Channel replies", input: {} }, root);
	if (admin) await place.makeThing({ kind: OrchestratorKind.name, name: "Delegation", input: {} }, root);
	opened = await applyGrants(root, opened);
	if (key === "") await store.putOpened(opened, root);
	else await store.putStarted({ key, opened }, root);
	return opened;
}

export const control = (root: Ctx<PiRoamPrincipal>, session: string) =>
	root.get(SessionControl, { session: session as never });

const SAY_AGAIN = [250, 500, 1000, 2000, 4000];

/** Says `text` to the session's agent; answers whether it took it. One `requestId` is said once. */
export async function say(
	root: Ctx<PiRoamPrincipal>,
	session: string,
	text: string,
	author:
		| { readonly kind: "person"; readonly person: PersonId; readonly name: string }
		| { readonly kind: "agent"; readonly session: never; readonly name: string },
	requestId: string,
	/** The waits between tries, in ms. */
	waits: readonly number[] = SAY_AGAIN,
): Promise<boolean> {
	for (let tried = 0; ; tried++) {
		try {
			await (await control(root, session)).send({ text, author, requestId }, root);
			return true;
		} catch (error) {
			const wait = waits[tried];
			// A session's worker can lose its link while it starts; Roam starts it anew. Anything else is no better later.
			if ((error as { code?: unknown } | null)?.code !== "unavailable" || wait === undefined) {
				console.warn(`slack: the first input was not taken: ${String(error)}`);
				return false;
			}
			await new Promise((resolve) => setTimeout(resolve, wait));
		}
	}
}
