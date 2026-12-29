// Environments picked in Pi Slack: who may use one, what a thread is pinned to, what a delegated thread gets, and the
// approval in the thread and the inbox.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { BACKGROUND_CONTEXT as context, Request, type RequestId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import { askKey } from "../grants.ts";
import { SlackStore } from "../store.ts";
import { environment, environmentPlugins, fake } from "./env.ts";
import { type World, world } from "./world.ts";

const SCRIPT = [
	callAnswer("delegate", { member: "reviewer", task: "Test task: read billing." }),
	callAnswer("env_services_status", { environment: "stage-demo", service: "billing" }),
	callAnswer("env_services_restart", { environment: "stage-demo", service: "billing" }),
	"Test reply from the scripted model.",
];

let w: World;
let service: Awaited<ReturnType<typeof fake>>;
let channel: WorkspaceId;
let atlas: string;
let stage: string;
let prod: string;

before(async () => {
	service = await fake();
	w = await world(SCRIPT, undefined, false, await environmentPlugins());
	channel = await w.channel("test-data");
	atlas = await w.agent("atlas");
	const members = [atlas, await w.agent("reviewer"), await w.agent("outsider")];
	await w.roster(w.owner, channel, "add", { members });
	stage = await environment(w, service, "stage-demo");
	prod = await environment(w, service, "prod-demo", { production: true });
});
after(async () => {
	await w.close();
	await service.close();
});

const post = (text: string, env?: string) =>
	w.call(w.owner, w.kinds.log, channel, "write", "post", {
		text,
		...(env === undefined ? {} : { environment: { id: env, channel: "test-data" } }),
	});
const opened = (handle: string, origin: string) =>
	w.eventually(async () => (await w.opened()).find((each) => each.handle === handle && each.origin === origin));
const pin = (key: string) => w.server(async (root) => (await root.get(SlackStore, {})).pin({ key }, root));
const approvals = (session: string) =>
	w.server(async (root) => (await root.get(SlackStore, {})).allApprovals({ session }, root));
const answer = (request: string, allow: boolean) =>
	w.as(w.owner, async (ctx) => {
		const ref = await ctx.get(Request, { request: request as RequestId });
		const held = ref as unknown as { answer: (args: unknown, ctx: unknown) => Promise<unknown> };
		return held.answer({ answer: { allow } }, ctx);
	});
const asking = (session: string) =>
	w.eventually(async () => (await approvals(session)).find((each) => each.status === "open"));
const settled = (session: string, request: string) =>
	w.eventually(async () => (await approvals(session)).find((e) => e.request === request && e.status !== "open"));
const restarts = () => service.services.get("billing")!.restarts;

describe("environments in Pi Slack", () => {
	test("nobody may use one until granted", async () => {
		await assert.rejects(post("@atlas go", stage), /@atlas may not use stage-demo/);
		const rules = [{ level: "channel", channel }];
		await w.office(w.owner, "manage", "setGrant", { thing: stage, rules });
		const list = (await w.office(w.owner, "read", "environments", {})) as unknown as {
			installed: boolean;
			list: { name: string; production: boolean; validUntil: number }[];
		};
		assert.equal(list.installed, true);
		assert.deepEqual(list.list.map((each) => each.name).sort(), ["prod-demo", "stage-demo"]);
		assert.ok(list.list.every((each) => each.validUntil > 0));
		for (const token of service.tokens()) assert.ok(!JSON.stringify(list).includes(token));
		await assert.rejects(post("@atlas go", prod), /may not use prod-demo/);
	});

	test("the thread is pinned, the delegated one gets the same, and approvals show and settle", async () => {
		const before = restarts();
		const sent = await post("@atlas Test data: check billing.", stage);
		assert.equal((await pin(sent.id))?.environment, stage);
		const lead = await opened("atlas", sent.id);
		assert.equal((await pin(lead.session))?.environment, stage);
		const helper = await opened("reviewer", sent.id);
		assert.equal((await pin(helper.session))?.environment, stage);
		const first = await asking(lead.session);
		assert.equal(first.tool, "env_services_restart");
		const second = await asking(helper.session);
		assert.equal(restarts(), before);
		// The thread's row is written first, the inbox's item right after it.
		await w.eventually(async () => {
			const items = await w.server(async (root) =>
				(await root.get(SlackStore, {})).allItems({ person: w.owner.person }, root),
			);
			return items.some((item) => item.request === first.request && item.outcome === "") || undefined;
		});
		await answer(first.request, true);
		assert.equal((await settled(lead.session, first.request)).status, "approved");
		await answer(second.request, false);
		assert.equal((await settled(helper.session, second.request)).status, "denied");
		await w.eventually(async () => restarts() === before + 1);
	});

	test("without one the tools say so; a person picks one for a running thread, only one the agent may use", async () => {
		const before = service.seen.length;
		const sent = await post("@reviewer Test data: check billing.");
		const thread = await opened("reviewer", sent.id);
		await new Promise((resolve) => setTimeout(resolve, 3000));
		assert.equal(service.seen.length, before, "nothing was sent");
		assert.equal(await pin(thread.session), null);
		const set = (env: string) =>
			w.office(w.owner, "manage", "setEnvironment", {
				session: thread.session,
				environment: env,
				channel: "test-data",
			});
		await assert.rejects(set(prod), /may not use/);
		await set(stage);
		assert.equal((await pin(thread.session))?.environment, stage);
		await set("");
		assert.equal(await pin(thread.session), null);
		await assert.rejects(
			w.office({ kind: "worker", session: thread.session as never }, "manage", "setEnvironment", {
				session: thread.session,
				environment: stage,
				channel: "",
			}),
		);
	});

	test("env: finds the messages sent with that environment, and no others", async () => {
		const found = async (query: string) => {
			const answer = (await w.office(w.owner, "read", "search", {
				query,
				zone: "UTC",
				channels: [{ id: channel, name: "test-data" }],
			})) as unknown as { results: { message: { text: string } }[] };
			return answer.results.map((each) => each.message.text);
		};
		assert.deepEqual(await found("env:stage-demo"), ["@atlas Test data: check billing."]);
		assert.deepEqual(await found("env:prod-demo"), []);
		assert.ok((await found("-env:stage-demo")).includes("@reviewer Test data: check billing."));
	});

	test("a direct message's environment is picked by its person, from what the agent may use", async () => {
		const reviewer = (await w.opened()).find((each) => each.handle === "reviewer")!;
		const rules = [
			{ level: "channel", channel },
			{ level: "agent", member: reviewer.member },
		];
		await w.office(w.owner, "manage", "setGrant", { thing: stage, rules });
		const { session } = (await w.office(w.owner, "manage", "openDm", { member: reviewer.member })) as unknown as {
			session: string;
		};
		const set = (environment: string) =>
			w.office(w.owner, "manage", "setEnvironment", { session, environment, channel: "" });
		await assert.rejects(set(prod), /may not use/);
		await set(stage);
		assert.equal((await pin(session))?.environment, stage);
		// The next test asks under the channel's grant again.
		await w.office(w.owner, "manage", "setGrant", { thing: stage, rules: [{ level: "channel", channel }] });
	});

	test("an Ask first grant asks for reads too", async () => {
		const rules = [{ level: "channel", channel }];
		await w.office(w.owner, "manage", "setGrant", { thing: askKey(stage), rules });
		const sent = await post("@reviewer Test data: read billing.", stage);
		const thread = await opened("reviewer", sent.id);
		assert.equal((await asking(thread.session)).tool, "env_services_status");
		assert.ok(context);
	});
});

describe("environments and a subagent", () => {
	let at: World;
	let remote: Awaited<ReturnType<typeof fake>>;
	const SPAWN = `try { await tools.pi__subagents__tools__spawn({ name: "helper", task: "Help." }); text("spawned"); } catch (error) { text("no spawn: " + error.message); }`;
	after(async () => {
		await at.close();
		await remote.close();
	});

	test("it acts on the thread's environment only, and is asked like its parent", async () => {
		remote = await fake();
		at = await world(
			[
				callAnswer("env_services_restart", { environment: "stage-demo", service: "billing" }),
				callAnswer("codemode", { code: SPAWN }),
				"Test reply from the scripted model.",
			],
			undefined,
			false,
			await environmentPlugins(),
		);
		const where = await at.channel("test-data");
		await at.roster(at.owner, where, "add", { members: [await at.agent("atlas")] });
		const stage = await environment(at, remote, "stage-demo");
		await environment(at, remote, "prod-demo", { production: true });
		const rules = [{ level: "channel", channel: where }];
		await at.office(at.owner, "manage", "setGrant", { thing: stage, rules });
		await at.call(at.owner, at.kinds.log, where, "write", "post", {
			text: "@atlas Test data: restart billing.",
			environment: { id: stage, channel: "test-data" },
		});
		const thread = await at.eventually(async () => (await at.opened())[0]);
		const rows = () =>
			at.server(async (root) => (await root.get(SlackStore, {})).allApprovals({ session: thread.session }, root));
		const approve = async (count: number) => {
			const row = await at.eventually(async () => {
				const all = await rows();
				return all.length >= count ? all.find((each) => each.status === "open") : undefined;
			});
			await at.as(at.owner, async (ctx) => {
				const ref = await ctx.get(Request, { request: row.request as RequestId });
				const held = ref as unknown as { answer: (args: unknown, ctx: unknown) => Promise<unknown> };
				return held.answer({ answer: { allow: true } }, ctx);
			});
		};
		const restarted = () => remote.services.get("billing")!.restarts;
		const before = restarted();
		await approve(1);
		await at.eventually(async () => restarted() === before + 1);
		// The subagent's own restart waits for a person as the parent's did.
		await at.eventually(async () => (await rows()).some((each) => each.status === "open"));
		assert.equal(restarted(), before + 1);
		await approve(2);
		await at.eventually(async () => restarted() === before + 2);
		const all = await rows();
		assert.equal(all.length, 2);
		assert.ok(all.every((each) => each.tool === "env_services_restart"));
		for (const token of remote.tokens()) assert.ok(!JSON.stringify(all).includes(token));
	});
});
