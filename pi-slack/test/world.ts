// A whole Pi with the plugin, a scripted model, the owner, channels and agents, for the end-to-end cases.
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	sessionOf,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { callerKey, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	owner as ownerOf,
	person,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { Channel, LogKind, MemberKind, OfficeKind, RosterKind } from "../contract.ts";
import { SlackStore } from "../store.ts";
import { pluginCopy } from "./copy.ts";

type ResultEntry = {
	readonly model?: readonly { readonly role: string; readonly content?: readonly { readonly text?: string }[] }[];
};

/** What a called method answers, read by each case as it knows it. */
type Answer = {
	readonly id: string;
	readonly notes: { readonly text: string; readonly edited: boolean }[];
	readonly results: { readonly message: { readonly text: string } }[];
	readonly threads: { readonly handle: string; readonly session: string | null }[];
};

export async function world(
	script: readonly unknown[] = ["done."],
	on?: TestServer,
	again = false,
	extra: readonly string[] = [],
) {
	const t = on ?? (await testServer({ plugins: [await pluginCopy(), ...extra, TEST_MODEL_PROVIDER] }, context));
	const owner = await ownerOf(t, context);
	const server = <T>(fn: (root: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> =>
		t.host.root(async (root) => fn(root as never), context);
	const as = async <T>(who: PiRoamPrincipal, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> => {
		const client = await t.client(who, context);
		return client.root(async (root) => fn(root as never), context);
	};
	const pi = await server(async (root) => {
		const found = (await (await root.get(Things, {})).pi({}, root)) as unknown;
		return (typeof found === "string" ? found : (found as { workspace: string }).workspace) as WorkspaceId;
	});
	if (!again) await testModelProvider(t, { workspace: pi, by: owner, script: script as never }, context);
	const rows = (workspace: WorkspaceId, kind: string) =>
		server(async (root) => {
			const list = await root.get(ThingsList, { workspace, kind: kind as never, from: "" });
			return (await until(list.list, () => true, root)).rows;
		});
	/** Calls a method of the thing of kind `Kind` in `workspace` as `who`, through the tick `tick`. */
	const call = async (
		who: PiRoamPrincipal,
		Kind: { readonly name: string; readonly contract: unknown },
		workspace: WorkspaceId,
		tick: string,
		method: string,
		args: unknown,
	): Promise<Answer> => {
		const row = (await rows(workspace, Kind.name))[0]!;
		return as(who, async (ctx) => {
			const ref = await ctx.get(Kind.contract as never, { workspace, thing: row.thing } as never);
			const held = withTicks(ref as never, tick as never) as
				| Record<string, (args: unknown, ctx: unknown) => Promise<never>>
				| undefined;
			if (held?.[method] === undefined) throw new Error(`refused: no ${method}`);
			return held![method]!(args, ctx);
		});
	};
	const channel = async (name: string): Promise<WorkspaceId> =>
		as(owner, async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace: pi }), "make")!;
			return (await place.makeWorkspace({ kind: Channel.name, name, input: {} }, ctx)).workspace;
		});
	const agent = async (handle: string) =>
		as(owner, async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace: pi }), "make")!;
			const made = await place.makeThing({ kind: MemberKind.name, name: handle, input: { handle } }, ctx);
			return made.thing as string;
		});
	const post = (who: PiRoamPrincipal, where: WorkspaceId, text: string) =>
		call(who, LogKind, where, "write", "post", { text });
	const roster = (who: PiRoamPrincipal, where: WorkspaceId, method: string, args: unknown) =>
		call(who, RosterKind, where, "edit", method, args);
	const office = (who: PiRoamPrincipal, tick: string, method: string, args: unknown, where: WorkspaceId = pi) =>
		call(who, OfficeKind, where, tick, method, args);
	/** Waits until `check` answers something truthy. */
	const eventually = async <T>(check: () => Promise<T>): Promise<NonNullable<T>> => {
		for (let i = 0; i < 300; i++) {
			const value = await check();
			if (value) return value;
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
		throw new Error("waited 30 s");
	};
	const opened = () => server(async (root) => (await root.get(SlackStore, {})).allOpened({}, root));
	const messages = (log: string) =>
		server(async (root) => {
			const store = await root.get(SlackStore, {});
			return (await store.older({ log: log as never, before: "~" }, root)).messages;
		});
	/** What the channel's log says of its threads, as the owner reads it. */
	const summaries = async (where: WorkspaceId, log: string) =>
		as(owner, async (ctx) => {
			const ref = await ctx.get(LogKind.contract, { workspace: where, thing: log as never });
			return until(withTicks(ref, "read")!.threads, () => true, ctx);
		});
	const logOf = async (where: WorkspaceId) => idOf(LogKind, (await rows(where, LogKind.name))[0]!)!;
	/** The ticks the agents of `session` hold on `thing` in `workspace`. */
	const agentTicks = (session: string, workspace: string, thing: string) =>
		server(async (root) => {
			const things = await root.get(Things, {});
			const key = callerKey({ kind: "worker", session: session as never });
			try {
				const answer = await things.answerOf(
					{ workspace: workspace as never, thing: thing as never, callerKey: key },
					root,
				);
				return answer?.ticks ?? [];
			} catch {
				return [];
			}
		});
	/** The text of every tool result of one of a session's conversations, in order. */
	const results = (session: string, conversation = "1") =>
		server(async (root) => {
			const found = await root.get(AgentConversation, {
				session: session as never,
				conversation: conversation as never,
			});
			const { entries } = found as unknown as {
				entries: (query: object, ctx: Ctx<PiRoamPrincipal>) => Promise<{ items: ResultEntry[] }>;
			};
			const { items } = await entries({ limit: 100, order: "ascending" }, root);
			return items
				.flatMap((entry) => entry.model ?? [])
				.filter((message) => message.role === "toolResult")
				.map((message) => (message.content ?? []).map((part) => part.text ?? "").join(""));
		});
	return {
		results,
		t,
		kinds: { log: LogKind },
		owner,
		pi,
		server,
		as,
		rows,
		call,
		channel,
		agent,
		post,
		roster,
		office,
		eventually,
		opened,
		messages,
		summaries,
		logOf,
		agentTicks,
		sessionOf,
		person: (name: string, places: readonly WorkspaceId[], role: "viewer" | "participant" | "editor" = "editor") =>
			person(t, { name, in: places, role }, context),
		close: () => t.close(context),
	};
}
export type World = Awaited<ReturnType<typeof world>>;
