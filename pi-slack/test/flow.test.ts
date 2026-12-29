// On a whole Pi with a scripted model: who runs, who may change what, delegation, grants, search and notes.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { Workspace, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import { LogKind, OrchestratorKind } from "../contract.ts";
import { SlackStore } from "../store.ts";
import { type World, world } from "./world.ts";

let w: World;
let ops: WorkspaceId;
let atlas: string;
let reviewer: string;
let scribe: string;

const script = [callAnswer("delegate", { member: "reviewer", task: "Look at it." }), "done."];

beforeEach(async () => {
	w = await world(script);
	ops = await w.channel("ops");
	atlas = await w.agent("atlas");
	reviewer = await w.agent("reviewer");
	scribe = await w.agent("scribe");
});
afterEach(() => w.close());

const add = (members: string[]) => w.roster(w.owner, ops, "add", { members });
const sessionOfHandle = async (handle: string, channel: string = ops) =>
	(await w.opened()).find((each) => each.handle === handle && each.channel === channel)!.session;

describe("who runs", () => {
	it("starts nothing untagged; @admin reaches the admin, who delegates; both answers are posted", async () => {
		await add([atlas, reviewer]);
		assert.deepEqual((await w.post(w.owner, ops, "morning all")).threads, []);
		assert.deepEqual((await w.post(w.owner, ops, "`@atlas` wrote to a@atlas.com\n```\n@admin\n```")).threads, []);
		assert.equal((await w.opened()).length, 0);
		const asked = await w.post(w.owner, ops, "@admin the deploy failed");
		assert.deepEqual(
			asked.threads.map((thread) => thread.handle),
			["atlas"],
		);
		const log = await w.logOf(ops);
		const answers = await w.eventually(async () => {
			const rows = (await w.messages(log)).filter((row) => row.author.kind === "agent");
			return rows.length === 2 ? rows : undefined;
		});
		assert.deepEqual(answers.map((row) => row.author.name).sort(), ["atlas", "reviewer"]);
		const origin = (await w.messages(log)).find((row) => row.id === asked.id)!;
		assert.deepEqual(
			origin.threads.map((thread) => thread.handle),
			["atlas", "reviewer"],
		);
		const opened = await w.opened();
		assert.equal(opened.length, 2);
		assert.deepEqual(opened.map((each) => [each.handle, each.admin, each.delegated]).sort(), [
			["atlas", true, false],
			["reviewer", false, true],
		]);

		// Both threads are counted: what was said in them and by whom.
		const summaries = await w.eventually(async () => {
			const found = await w.summaries(ops, log);
			return found.length === 2 && found.every((each) => each.count === 2) ? found : undefined;
		});
		const people = (handle: string) => {
			const session = opened.find((each) => each.handle === handle)!.session;
			const found = summaries.find((each) => each.session === session)!;
			assert.ok(found.first <= found.last);
			return found.people.map((each) => `${each.kind}:${each.name}`);
		};
		assert.deepEqual(people("atlas"), [`person:${w.owner.name}`, "agent:atlas"]);
		assert.deepEqual(people("reviewer"), ["agent:atlas", "agent:reviewer"]);

		// An agent's own words with a handle start nothing.
		const session = await sessionOfHandle("atlas");
		const agent = { kind: "worker", session: session as never } as const;
		const said = await w.as(agent, async (ctx) => {
			const held = await ctx.get(LogKind.contract, { workspace: session as WorkspaceId, thing: log });
			return withTicks(held, "write")!.post({ text: "@reviewer again" }, ctx);
		});
		assert.deepEqual(said.threads, []);
		assert.equal((await w.opened()).length, 2);
	});

	it("says so when @admin has no one to reach, and no agent may take the name", async () => {
		assert.deepEqual((await w.post(w.owner, ops, "@admin?")).threads, [{ handle: "admin", session: null }]);
		await assert.rejects(() => w.agent("admin"), /taken/);
		await assert.rejects(() => w.agent("atlas"), /taken/);
	});
});

describe("membership", () => {
	it("is changed by editors, holds one admin and bounds who can be mentioned", async () => {
		const reader = await w.person("Vic", [ops], "participant");
		await assert.rejects(() => w.roster(reader, ops, "add", { members: [atlas] }), /refused/);
		await add([atlas, reviewer]);
		const roster = async () =>
			(await w.server(async (root) => (await root.get(SlackStore, {})).channels({}, root))).find(
				(row) => row.channel === ops,
			)!.roster;
		assert.deepEqual(await roster(), { members: [atlas, reviewer], admin: atlas });
		await w.roster(w.owner, ops, "setAdmin", { member: reviewer });
		assert.equal((await roster()).admin, reviewer);
		await assert.rejects(() => w.roster(w.owner, ops, "setAdmin", { member: scribe }), /must be a member/);
		await assert.rejects(() => w.post(w.owner, ops, "@scribe help"), /not a member/);
		assert.equal((await w.opened()).length, 0);
		await w.roster(w.owner, ops, "remove", { member: reviewer });
		assert.deepEqual(await roster(), { members: [atlas], admin: atlas });
		await assert.rejects(() => w.post(w.owner, ops, "@reviewer help"), /not a member/);
	});

	it("lets only the admin's thread delegate, at most six times a message", async () => {
		await add([atlas, reviewer]);
		await w.post(w.owner, ops, "@reviewer one");
		const member = await sessionOfHandle("reviewer");
		assert.equal((await w.rows(member as WorkspaceId, OrchestratorKind.name)).length, 0);
		await w.post(w.owner, ops, "@atlas two");
		const admin = await sessionOfHandle("atlas");
		const delegate = (who: Parameters<World["call"]>[0]) =>
			w.call(who, OrchestratorKind, admin as WorkspaceId, "write", "delegate", { member: "reviewer", task: "go" });
		await assert.rejects(() => delegate(w.owner), /own agent/);
		const agentOfAdmin = { kind: "worker", session: admin as never } as const;
		// The scripted model has delegated once already.
		const count = async () => (await w.opened()).filter((each) => each.delegated).length;
		await w.eventually(async () => (await count()) === 1);
		for (let i = 1; i < 6; i++) await delegate(agentOfAdmin);
		await assert.rejects(() => delegate(agentOfAdmin), /at most 6/);
		assert.equal(await count(), 6);
		const inbox = await w.server(async (root) =>
			(await root.get(SlackStore, {})).allItems({ person: w.owner.person }, root),
		);
		assert.equal(inbox.filter((item) => item.kind === "cap").length, 1);
	});
});

describe("tool grants", () => {
	it("enforces all four levels in the sessions, and an agent cannot take a tool back", async () => {
		await add([atlas, reviewer]);
		const tools = new Map((await w.rows(w.pi, "")).map((row) => [row.name, row.thing as string]));
		const set = (name: string, rules: unknown) =>
			w.office(w.owner, "manage", "setGrant", { thing: tools.get(name), rules });
		// Nobody has it until it is granted.
		await set("Plugin tools", [{ level: "global" }]);
		await set("Docs", [{ level: "admin", channel: ops }]);
		await set("Context tools", [{ level: "channel", channel: ops }]);
		await set("Model tools", [{ level: "agent", member: reviewer }]);
		await set("Code mode", []);
		await w.post(w.owner, ops, "@atlas @reviewer go");
		await w.office(w.owner, "use", "openDm", { member: atlas });
		await w.office(w.owner, "use", "openDm", { member: reviewer });
		const names = ["Plugin tools", "Docs", "Context tools", "Model tools", "Code mode"];
		const effective = async (session: string) => {
			const held = await Promise.all(names.map((name) => w.agentTicks(session, session, tools.get(name)!)));
			return names.filter((_, at) => held[at]!.length > 0);
		};
		const admin = await sessionOfHandle("atlas");
		const member = await sessionOfHandle("reviewer");
		assert.deepEqual(await effective(admin), ["Plugin tools", "Docs", "Context tools"]);
		assert.deepEqual(await effective(member), ["Plugin tools", "Context tools", "Model tools"]);
		assert.deepEqual(await effective(await sessionOfHandle("atlas", "")), ["Plugin tools"]);
		assert.deepEqual(await effective(await sessionOfHandle("reviewer", "")), ["Plugin tools", "Model tools"]);

		// The session's own agent: it can neither show the tool again nor reach it by id elsewhere.
		const agent = { kind: "worker", session: member as never } as const;
		await assert.rejects(() =>
			w.as(agent, async (ctx) => {
				const place = await ctx.get(Workspace, { workspace: member as WorkspaceId });
				const hide = withTicks(place, "hide");
				if (hide === undefined) throw new Error("refused");
				await hide.hideThing({ thing: tools.get("Docs") as never, shown: true }, ctx);
			}),
		);
		for (const elsewhere of [w.pi, ops])
			assert.deepEqual(await w.agentTicks(member, elsewhere, tools.get("Docs")!), []);
		assert.deepEqual(await effective(member), ["Plugin tools", "Context tools", "Model tools"]);

		// A change reaches threads already open.
		await w.roster(w.owner, ops, "setAdmin", { member: reviewer });
		assert.deepEqual(await effective(admin), ["Plugin tools", "Context tools"]);
		await set("Code mode", null);
		assert.ok((await effective(admin)).includes("Code mode"));
		await w.roster(w.owner, ops, "remove", { member: atlas });
		assert.deepEqual(await effective(admin), ["Plugin tools", "Code mode"]);
	});
});

describe("what a person reads", () => {
	const search = (who: Parameters<World["call"]>[0], query: string, channels: WorkspaceId[], where: WorkspaceId) =>
		w.office(
			who,
			"read",
			"search",
			{ query, zone: "UTC", channels: channels.map((id) => ({ id, name: id === ops ? "ops" : "secret" })) },
			where,
		);

	it("searches only channels the caller can read", async () => {
		const secret = await w.channel("secret");
		await w.post(w.owner, ops, "shared plan");
		await w.post(w.owner, secret, "secret plan");
		const bob = await w.person("Bob", [ops], "participant");
		const texts = async (who: typeof bob, query: string) =>
			(await search(who, query, [ops, secret], ops)).results.map((found) => found.message.text);
		assert.deepEqual(await texts(bob, "plan"), ["shared plan"]);
		assert.deepEqual(await texts(bob, "in:#secret plan"), []);
		assert.deepEqual(await texts(w.owner, "plan"), ["secret plan", "shared plan"]);
	});

	it("keeps notes to their writer", async () => {
		const ann = await w.person("Ann", [ops]);
		const bob = await w.person("Bob", [ops]);
		const keep = (who: typeof ann, method: string, args: unknown) => w.office(who, "keep", method, args, ops);
		const note = await keep(ann, "addNote", { text: "ann's to-do https://example.com @atlas" });
		assert.equal((await w.opened()).length, 0);
		assert.deepEqual((await keep(bob, "notes", {})).notes, []);
		await assert.rejects(() => keep(bob, "editNote", { id: note.id, text: "x" }), /no such note/);
		await assert.rejects(() => keep(bob, "deleteNote", { id: note.id }), /no such note/);
		assert.equal((await search(bob, "to-do", [ops], ops)).results.length, 0);
		assert.equal((await search(ann, "in:me has:link", [ops], ops)).results.length, 1);
		await keep(ann, "editNote", { id: note.id, text: "edited" });
		assert.deepEqual(
			(await keep(ann, "notes", {})).notes.map((each: { text: string; edited: boolean }) => [
				each.text,
				each.edited,
			]),
			[["edited", true]],
		);
		await keep(ann, "deleteNote", { id: note.id });
		assert.deepEqual((await keep(ann, "notes", {})).notes, []);
	});
});
