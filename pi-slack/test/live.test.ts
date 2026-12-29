// The gate, the inbox and runs on a whole Pi with a scripted model.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	Request,
	type RequestId,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import { SlackDesk, SlackFeed, SlackGate } from "../contract-live.ts";
import { askKey } from "../grants.ts";
import { SlackStore } from "../store.ts";
import { type World, world } from "./world.ts";

let w: World;
afterEach(() => w.close());

/** A channel with @atlas, whose Coding asks first, and a file the scripted call would make. */
async function setup(script?: unknown[]) {
	const file = join(mkdtempSync(join(tmpdir(), "slack-gate-")), "ran");
	w = await world(script ?? [callAnswer("bash", { command: `touch '${file.replaceAll("\\", "/")}'` }), "done."]);
	const ops = await w.channel("ops");
	const atlas = await w.agent("atlas");
	await w.roster(w.owner, ops, "add", { members: [atlas] });
	// A fresh test Pi holds no Coding thing: the owner adds one to the channel.
	const made = await w.as(w.owner, async (ctx) => {
		const place = withTicks(await ctx.get(Workspace, { workspace: ops }), "make")!;
		return place.makeThing(
			{ kind: "pi.tools.coding" as never, name: "Coding", input: { disabled: [] } as never },
			ctx,
		);
	});
	const coding = made.thing as string;
	const rules = [{ level: "channel", channel: ops }];
	await w.office(w.owner, "manage", "setGrant", { thing: coding, rules });
	await w.office(w.owner, "manage", "setGrant", { thing: askKey(coding), rules });
	return { ops, file, atlas };
}

const approvals = () =>
	w.server(async (root) => {
		const store = await root.get(SlackStore, {});
		const all = await store.allOpened({}, root);
		return (await Promise.all(all.map((each) => store.allApprovals({ session: each.session }, root)))).flat();
	});
const items = (person: string) => w.server(async (root) => (await root.get(SlackStore, {})).allItems({ person }, root));
const answer = (who: Parameters<World["as"]>[0], request: string, allow: boolean) =>
	w.as(who, async (ctx) => {
		const ref = await ctx.get(Request, { request: request as RequestId });
		const held = ref as unknown as { answer: (args: unknown, ctx: unknown) => Promise<unknown> };
		return held.answer({ answer: { allow } }, ctx);
	});
const asked = () => w.eventually(async () => (await approvals()).find((each) => each.status === "open"));
const settledItem = (kind: string) =>
	w.eventually(async () =>
		(await items(w.owner.person)).find((item) => item.kind === kind && (kind !== "approval" || item.outcome !== "")),
	);

describe("ask first", () => {
	it("holds the call until a person allows it, and settles the item where it is", async () => {
		const { ops, file } = await setup();
		await w.post(w.owner, ops, "@atlas go");
		const row = await asked();
		assert.equal(row.tool, "bash");
		await new Promise((resolve) => setTimeout(resolve, 1500));
		assert.equal(existsSync(file), false);
		const before = (await items(w.owner.person)).filter((item) => item.kind === "approval");
		assert.equal(before.length, 1);

		const session = (await w.opened())[0]!.session;
		const agent = { kind: "worker", session: session as never } as const;
		await assert.rejects(() => answer(agent, row.request, true));
		const viewer = await w.person("vera", [ops as WorkspaceId], "viewer");
		await assert.rejects(() => answer(viewer, row.request, true));
		assert.equal(existsSync(file), false);

		await answer(w.owner, row.request, true);
		await w.eventually(async () => existsSync(file));
		const after = await settledItem("approval");
		assert.equal(after.outcome, "approved");
		assert.equal(after.id, before[0]!.id);
		assert.equal((await settledItem("finished")).channel, ops);
	});

	it("never runs a denied call", async () => {
		const { ops, file } = await setup();
		await w.post(w.owner, ops, "@atlas go");
		await answer(w.owner, (await asked()).request, false);
		assert.equal((await settledItem("approval")).outcome, "denied");
		await settledItem("finished");
		assert.equal(existsSync(file), false);
	});
});

describe("the inbox", () => {
	it("tells those in the thread and no one else, and is its person's alone", async () => {
		const { ops } = await setup(["fine."]);
		const vera = await w.person("vera", [ops], "editor");
		await w.post(w.owner, ops, "@atlas go");
		const item = await settledItem("finished");
		assert.equal(item.read, false);
		assert.equal((await items(vera.person)).length, 0);
		const read = (who: typeof vera) =>
			w.as(who, async (ctx) => {
				const desk = await ctx.get(SlackDesk, { person: w.owner.person });
				return until(desk.items, () => true, ctx);
			});
		assert.equal((await read(w.owner)).length, 1);
		await assert.rejects(() => read(vera));
		const stranger = await w.person("sam", [], "viewer");
		await assert.rejects(() =>
			w.as(stranger, async (ctx) => {
				const feed = await ctx.get(SlackFeed, { session: item.session as never });
				return until(feed.runs, () => true, ctx);
			}),
		);
		await w.as(w.owner, async (ctx) => (await ctx.get(SlackDesk, { person: w.owner.person })).readAll({}, ctx));
		assert.equal((await items(w.owner.person))[0]!.read, true);
		assert.equal((await w.opened()).length, 1);
	});

	// The test provider cannot fail a run, so the worker's own report is made here as the gate makes it.
	it("says when a run failed or its agent asked, once each, and only its own worker may say so", async () => {
		const { ops } = await setup(["fine."]);
		await w.post(w.owner, ops, "@atlas go");
		await settledItem("finished");
		const session = (await w.opened())[0]!.session;
		const report = (who: Parameters<World["as"]>[0], method: "ended" | "question") =>
			w.as(who, async (ctx) => {
				const gate = await ctx.get(SlackGate, { session: session as never });
				return method === "ended" ? gate.ended({ kind: "failed" }, ctx) : gate.question({}, ctx);
			});
		await assert.rejects(() => report(w.owner, "ended"));
		const agent = { kind: "worker", session: session as never } as const;
		for (const method of ["ended", "ended", "question"] as const) await report(agent, method);
		const kinds = (await items(w.owner.person)).map((item) => item.kind).sort();
		assert.deepEqual(kinds, ["asked", "failed", "finished"]);
		const runs = await w.server(async (root) => (await root.get(SlackStore, {})).allRuns({ session }, root));
		assert.equal(runs[0]!.task, "@atlas go");
		assert.ok(runs[0]!.ended > 0);
	});
});

describe("a restart", () => {
	it("keeps a waiting call waiting, and it runs once allowed", async () => {
		const { ops, file } = await setup();
		await w.post(w.owner, ops, "@atlas go");
		const row = await asked();
		const t = await w.t.restart(context);
		w = await world([], t, true);
		assert.equal((await asked()).request, row.request);
		assert.equal(existsSync(file), false);
		const session = (await w.opened())[0]!.session;
		const runs = await w.server(async (root) => (await root.get(SlackStore, {})).allRuns({ session }, root));
		assert.equal(runs[0]!.ended, 0);
		await answer(w.owner, row.request, true);
		await w.eventually(async () => existsSync(file));
	});
});
