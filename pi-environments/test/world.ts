// A whole Pi with the plugin, the demo's tools, a scripted model and the fake service; no Pi Slack.
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	Request,
	type RequestId,
	sessionOf,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	owner as ownerOf,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { Config } from "../config.ts";
import { EnvironmentKind } from "../contract.ts";
import { fakeService } from "../fake/service.ts";
import { Link } from "../link.ts";
import { pluginCopy } from "./copy.ts";

export async function world(script: readonly unknown[] = ["done."], extra: readonly string[] = []) {
	const fake = await fakeService({ key: "long-lived-key-7f3a9c21" });
	const copy = await pluginCopy();
	const more = await Promise.all(extra.map((each) => pluginCopy(each)));
	const t = await testServer({ plugins: [copy, await pluginCopy("demo"), ...more, TEST_MODEL_PROVIDER] }, context);
	return setUp(t, fake, script);
}

/** The helpers on a server that already runs, a page's too. */
export async function setUp(
	t: Awaited<ReturnType<typeof testServer>>,
	fake: Awaited<ReturnType<typeof fakeService>>,
	script: readonly unknown[],
) {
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
	await testModelProvider(t, { workspace: pi, by: owner, script: script as never }, context);

	await server(async (root) => {
		const vault = (await root.get(OneThing, { kind: FileVaultKind.name })).thing;
		await until(vault, (id) => id !== "", within("the file vault", root));
	});

	const environment = (name: string) =>
		as(owner, async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace: pi }), "make")!;
			return (await place.makeThing({ kind: EnvironmentKind.name as never, name, input: { name } as never }, ctx))
				.thing as string;
		});
	/** Runs `fn` with the environment thing's `edit` methods as `who`. */
	const edit = <T>(thing: string, fn: (held: Held, ctx: never) => Promise<T>, who: PiRoamPrincipal = owner) =>
		as(who, async (ctx) => {
			const ref = await ctx.get(EnvironmentKind.contract, { workspace: pi, thing: thing as never });
			const held = withTicks(ref, "edit");
			if (held === undefined) throw new Error("refused: no edit");
			return fn(held as unknown as Held, ctx as never);
		});
	const view = (thing: string) =>
		as(owner, async (ctx) => {
			const ref = await ctx.get(EnvironmentKind.contract, { workspace: pi, thing: thing as never });
			return until(withTicks(ref, "read")!.view, () => true, ctx);
		});
	const audit = (thing: string) =>
		as(owner, async (ctx) => {
			const ref = await ctx.get(EnvironmentKind.contract, { workspace: pi, thing: thing as never });
			return (await withTicks(ref, "read")!.audit({ before: "" }, ctx)).entries;
		});
	const config = (name: string, over: Partial<Config> = {}): Config => ({
		label: name,
		colour: "green",
		production: false,
		enabled: true,
		baseUrl: fake.url,
		allowedHosts: [fake.host],
		privateHosts: [],
		source: "http",
		settings: { url: `${fake.url}/token`, headers: "x-api-key: {secret:key}" },
		header: "Authorization: Bearer {token}",
		read: "allow",
		change: "ask",
		timeoutMs: 5000,
		maxBytes: 100_000,
		healthPath: "/health",
		...over,
	});
	/** An environment set up against the fake service, with its key saved. */
	const ready = async (name: string, over: Partial<Config> = {}) => {
		const thing = await environment(name);
		await edit(thing, async (held, ctx) => {
			await held.set(config(name, over), ctx);
			await held.setSecret({ name: "key", value: fake.key }, ctx);
		});
		return thing;
	};
	const link = <T>(fn: (link: Linked, ctx: never) => Promise<T>) =>
		server(async (root) => fn((await root.get(Link, {})) as unknown as Linked, root as never));
	const session = (name = "work") =>
		server(async (root) => {
			const things = await root.get(Things, {});
			const models = await root.get(SessionModels, { workspace: pi, agents: "new" });
			await until(models.complete, (done) => done, root);
			const found = (await withTicks(models, "worker")!.list({}, root)).findLast((each) => each.models.length > 0)!;
			const model = { provider: found.provider, model: found.models[0]!.model, thinking: "medium" as const };
			const by = { kind: "person" as const, person: owner.person };
			const made = await makeWorkspace(
				things,
				SessionWorkspace,
				{ workspace: pi, name, input: { model }, by },
				root,
			);
			return sessionOf(made.workspace) as string;
		});
	const say = (session: string, text: string) =>
		server(async (root) => {
			const control = await root.get(SessionControl, { session: session as never });
			const author = { kind: "person" as const, person: owner.person, name: owner.name };
			await control.send({ text, author, requestId: `${Date.now()}-${text}` }, root);
		});
	/** Everything the main conversation holds, as text. */
	const transcript = (session: string) =>
		as(owner, async (ctx) => {
			const found = await ctx.get(AgentConversation, { session: session as never, conversation: "1" as never });
			const { entries } = found as unknown as { entries: (q: object, ctx: unknown) => Promise<unknown> };
			return JSON.stringify(await entries({ limit: 100, order: "ascending" }, ctx));
		});
	const answer = (request: string, allow: boolean, who: PiRoamPrincipal = owner) =>
		as(who, async (ctx) => {
			const ref = await ctx.get(Request, { request: request as RequestId });
			const held = ref as unknown as { answer: (args: unknown, ctx: unknown) => Promise<unknown> };
			return held.answer({ answer: { allow } }, ctx);
		});
	const eventually = async <T>(check: () => Promise<T>): Promise<NonNullable<T>> => {
		for (let i = 0; i < 300; i++) {
			// A session's worker may still be starting, or start again: Roam says so, and it is asked again.
			const value = await check().catch((error) => {
				if (error?.code === "unavailable") return undefined;
				throw error;
			});
			if (value) return value;
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
		throw new Error("waited 30 s");
	};
	const rows = (kind: string) =>
		server(async (root) => {
			const list = await root.get(ThingsList, { workspace: pi, kind: kind as never, from: "" });
			return (await until(list.list, () => true, root)).rows;
		});
	const close = async () => {
		await t.close(context);
		await fake.close();
	};
	return {
		t,
		fake,
		owner,
		pi,
		server,
		as,
		environment,
		edit,
		view,
		audit,
		config,
		ready,
		link,
		session,
		say,
		transcript,
		answer,
		eventually,
		rows,
		close,
	};
}

type Held = {
	set(config: Config, ctx: never): Promise<null>;
	setSecret(args: { name: string; value: string }, ctx: never): Promise<null>;
	removeSecret(args: { name: string }, ctx: never): Promise<null>;
	test(args: object, ctx: never): Promise<{ ok: boolean; message: string }>;
};
type Linked = {
	list(args: object, ctx: never): Promise<{ id: string; name: string; production: boolean }[]>;
	bind(
		args: { session: string; environment: string | null; channel: string; agent: string; mode: string },
		ctx: never,
	): Promise<null>;
	request(
		args: { environment: string; method: string; path: string; by: string },
		ctx: never,
	): Promise<{ status: number; headers: Record<string, string>; body: string }>;
};
export type World = Awaited<ReturnType<typeof world>>;
