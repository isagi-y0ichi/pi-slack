// The plugins' contracts are reached by name here, so their members are not typed.
// biome-ignore-all lint/suspicious/noExplicitAny: see above.
// Grants as they are now, what a channel that isn't there gives, which tools nobody has, and what a delete leaves.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { person } from "@earendil-works/pi-roam/v1/testing";
import { Calls } from "isagi-environments/contract";
import { Link } from "isagi-environments/link";
import { SlackGate } from "../contract-live.ts";
import { envLink } from "../env-server.ts";
import { askKey, defaultRules } from "../grants.ts";
import { inOrder } from "../order.ts";
import { say } from "../sessions.ts";
import { SlackStore } from "../store.ts";
import { environment, environmentPlugins, fake } from "./env.ts";
import { type World, world } from "./world.ts";

const withEnvironments = async (fn: (w: World, svc: Awaited<ReturnType<typeof fake>>) => Promise<unknown>) => {
	const svc = await fake();
	const w = await world(["done."], undefined, false, await environmentPlugins());
	// A restart makes another world over the same Pi: that one is closed.
	let last = w;
	try {
		last = ((await fn(w, svc)) as World | undefined) ?? w;
	} finally {
		await last.close();
		await svc.close();
	}
};

const store = <T>(w: World, fn: (rows: any, root: never) => Promise<T>) =>
	w.server(async (root) => fn(await root.get(SlackStore, {}), root as never));

const as = <T>(w: World, session: string, fn: (ctx: any) => Promise<T>) =>
	w.as({ kind: "worker", session } as never, fn as never) as Promise<T>;
const envCheck = (w: World, session: string, environmentName: string) =>
	as(w, session, async (ctx) => {
		const calls = (await ctx.get(Calls, { session })) as any;
		const args = { call: `c${Math.random()}`, tool: "services.restart", input: '{"service":"billing"}' };
		return (await calls.check({ ...args, environment: environmentName }, ctx)).decision as string;
	});
const gate = (w: World, session: string) =>
	as(w, session, async (ctx) => {
		const held = (await ctx.get(SlackGate, { session: session as never })) as any;
		return (await held.check({ tool: "env_services_restart", digest: "d" }, ctx)) as { block: string };
	});
const binding = (w: World, session: string) =>
	w.server(async (root) => ((await root.get(Link, {})) as any).binding({ session }, root)) as Promise<{
		mode: string;
	} | null>;

async function thread(w: World, svc: Awaited<ReturnType<typeof fake>>) {
	const ops = await w.channel("ops");
	const atlas = await w.agent("atlas");
	await w.roster(w.owner, ops, "add", { members: [atlas] });
	const stage = await environment(w, svc, "stage", { change: "allow" });
	const other = await environment(w, svc, "other");
	const rules = [{ level: "channel", channel: ops }];
	for (const thing of [stage, other]) await w.office(w.owner, "manage", "setGrant", { thing, rules });
	const sent = { text: "@atlas go", environment: { id: stage, channel: "ops" } };
	await w.call(w.owner, w.kinds.log, ops, "write", "post", sent);
	const opened = await w.eventually(async () => (await w.opened())[0]);
	await w.eventually(async () => (await binding(w, opened.session))?.mode === "allow");
	return { ops, atlas, stage, rules, opened, session: opened.session };
}

describe("grants as they are now", () => {
	it("holds a grant changed in the store before any session is bound again", () =>
		withEnvironments(async (w, svc) => {
			const { stage, rules, session } = await thread(w, svc);
			assert.equal(await envCheck(w, session, "stage"), "allow");
			// The store alone: what is true between a grant's write and the sessions being bound, or after a stop there.
			await store(w, (rows, root) => rows.setGrant({ thing: askKey(stage), rules }, root));
			assert.equal(await envCheck(w, session, "stage"), "ask");
			await store(w, (rows, root) => rows.setGrant({ thing: stage, rules: [] }, root));
			assert.equal(await envCheck(w, session, "stage"), "refused");
			// Another environment is still granted, so the tool is offered: its thread's own is not.
			assert.notEqual((await gate(w, session)).block, "");
		}));

	it("binds every session again at a start", () =>
		withEnvironments(async (w, svc) => {
			const { stage, session } = await thread(w, svc);
			await store(w, (rows, root) => rows.setGrant({ thing: stage, rules: [] }, root));
			const again = await world([], await w.t.restart(context), true);
			await again.eventually(async () => (await binding(again, session))?.mode === "off");
			return again;
		}));
});

describe("a channel that is not there", () => {
	it("is neither counted nor exported, another person's notes by that name", () =>
		withEnvironments(async (w) => {
			const ops = await w.channel("ops");
			const viewer = (await person(w.t, { name: "vic", in: [ops], role: "viewer" }, context)) as never;
			const id = `~${w.owner.person}`;
			await w.office(w.owner, "keep", "addNote", { text: "PRIVATE" });
			for (const [method, args] of [
				["export", { kind: "channel", id, name: "x" }],
				["footprint", { kind: "channel", id }],
			] as const)
				await assert.rejects(w.office(viewer, "read", method, args, ops as WorkspaceId), /not a channel/);
			// A channel nobody used yet can still be deleted: its count is of nothing.
			await w.office(w.owner, "read", "footprint", { kind: "channel", id: ops });
			const none = { kind: "channel", id: "0190aaaa-0000-7000-8000-000000000001", name: "x" };
			await assert.rejects(w.office(w.owner, "read", "export", none, ops as WorkspaceId), /not a channel/);
		}));
});

describe("tools nobody set", () => {
	it("gives a kind it does not know to nobody", () => {
		for (const from of ["pi", "channel"]) assert.deepEqual(defaultRules("acme.deploy.tools", from, "pi"), []);
		assert.deepEqual(defaultRules("pi.context.tools", "pi", "pi"), [{ level: "global" }]);
		assert.deepEqual(defaultRules("pi.subagents.tools", "c", "pi"), [{ level: "channel", channel: "c" }]);
	});
});

describe("what a removed channel leaves", () => {
	it("is no count, no started thread and no environment binding", () =>
		withEnvironments(async (w, svc) => {
			const { ops, atlas, opened, session } = await thread(w, svc);
			const key = `${opened.origin}:${atlas}`;
			const left = async () => ({
				counted: await store(w, (rows, root) => rows.counted({ session }, root)),
				started: await store(w, (rows, root) => rows.startedAs({ key }, root)),
				binding: await binding(w, session),
			});
			await w.eventually(async () => (await left()).counted);
			const before = await left();
			assert.notEqual(before.started, "");
			assert.notEqual(before.binding, null);
			await w.office(w.owner, "manage", "remove", { kind: "channel", id: ops });
			await w.eventually(async () => (await w.opened()).length === 0);
			await w.eventually(async () => {
				const now = await left();
				return now.counted === null && now.started === "" && now.binding === null;
			});
		}));
});

describe("open approvals", () => {
	it("keeps the oldest first and what is decided newest first", () => {
		const row = (id: string, at: number, open: boolean) => ({ id, at, open });
		const rows = [row("done-old", 1, false), row("b", 3, true), row("done-new", 4, false), row("a", 2, true)];
		assert.deepEqual(
			inOrder(rows, (each) => each.open).map((each) => each.id),
			["a", "b", "done-new", "done-old"],
		);
	});
});

describe("the environments plugin, off or not answering", () => {
	const runtime = (row: unknown) => ({ value: { plugins: { rows: () => ({ byName: () => row }) } } }) as never;
	const never = { get: () => new Promise(() => {}) } as never;

	it("is not waited for", async () => {
		const free = (on: boolean) => ({ switch: { kind: "free", on, from: "app" } });
		assert.equal(await envLink(never, runtime(undefined)), null);
		assert.equal(await envLink(never, runtime(free(false))), null);
		assert.equal(await envLink(never, runtime({ switch: null })), null);
		const before = performance.now();
		assert.equal(await envLink(never, runtime(free(true)), 50), null);
		assert.ok(performance.now() - before < 1000);
		const link = { list: 1 };
		assert.equal(await envLink({ get: async () => link } as never, runtime(free(true))), link);
	});
});

describe("what is written while a channel goes", () => {
	it("brings nothing of it back", async () => {
		const w = await world(["done."]);
		try {
			const ops = await w.channel("ops");
			await w.roster(w.owner, ops, "add", { members: [await w.agent("atlas")] });
			await w.post(w.owner, ops, "@atlas go");
			const opened = await w.eventually(async () => (await w.opened())[0]);
			await w.eventually(async () => ((await w.opened())[0]?.posted ?? 0) > 0);
			// An older copy does not take back that its answer was posted.
			await store(w, (rows, root) => rows.updateOpened({ ...opened, posted: 0 }, root));
			assert.ok((await w.opened())[0]!.posted > 0);
			const session = opened.session;
			await store(w, async (rows, root) => {
				await rows.forget({ sessions: [session], channel: ops, member: "" }, root);
				await rows.updateOpened({ ...opened, posted: 1 }, root);
				const counted = { entry: 1, stamp: 1, count: 1, first: 1, last: 1, people: [], persons: [] };
				await rows.putCounted({ session, counted }, root).catch(() => {});
				assert.equal(await rows.opened({ session }, root), null);
				assert.equal(await rows.counted({ session }, root), null);
			});
		} finally {
			await w.close();
		}
	});
});

describe("an agent whose worker drops while it starts", () => {
	const by = { kind: "person", person: "p", name: "Root" } as never;
	const failing = (times: number, code: string) => {
		const sent: string[] = [];
		const send = async ({ requestId }: { requestId: string }) => {
			sent.push(requestId);
			if (sent.length <= times) throw Object.assign(new Error("the link closed"), { code });
		};
		return { sent, root: { get: async () => ({ send }) } as never };
	};

	it("is told again, as the same request, and given up on only after that", async () => {
		const twice = failing(2, "unavailable");
		assert.equal(await say(twice.root, "s", "go", by, "one", [1, 1, 1]), true);
		assert.deepEqual(twice.sent, ["one", "one", "one"]);
		const always = failing(9, "unavailable");
		assert.equal(await say(always.root, "s", "go", by, "one", [1, 1]), false);
		assert.equal(always.sent.length, 3);
		const refused = failing(9, "forbidden");
		assert.equal(await say(refused.root, "s", "go", by, "one", [1, 1]), false);
		assert.equal(refused.sent.length, 1);
	});
});
