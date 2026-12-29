// The fences around what an agent can do, held in code: the closed list of reach.ts, the gate that asks the server
// about every call, and subagents inside it. Each script here tries what a hostile message or file might talk a model
// into.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, it } from "node:test";
import { Request, type RequestId, Workspace, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import { askKey } from "../grants.ts";
import { PRODUCT } from "../name.ts";
import { VERSION } from "../plugin.ts";
import { reachOf } from "../reach.ts";
import { resync } from "../sessions.ts";
import { SlackStore } from "../store.ts";
import { type World, world } from "./world.ts";

let w: World | undefined;
afterEach(async () => {
	await w?.close();
	w = undefined;
});

it("keeps one version number", () => {
	for (const file of ["package.json", "plugin.json"])
		assert.equal(JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), "utf8")).version, VERSION);
});

it("is named what its one constant says", () => {
	assert.equal(JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8")).title, PRODUCT);
});

describe("what a name reaches", () => {
	it("never reaches a tool that changes tools, roles, places or instructions", () => {
		const never = [
			"pi__things__workspace__remove",
			"pi__things__workspace__rename",
			"pi__things__workspace__hide",
			"pi__things__workspace__set_role",
			"pi__things__workspace__invite",
			"pi__things__workspace__ask_elevation",
			"pi__things__workspace__request",
			"pi__things__workspace__roles",
			"pi__tools__coding__make",
			"pi__mcp__server__make",
			"pi__mcp__server__configure",
			"pi__prompt__instructions__make",
			"pi__ports__forwards__switch",
			"pi__harness__places__config",
			"archive",
			"a_tool_nobody_knows",
		];
		for (const name of never) assert.equal(reachOf(name).kind, "never", name);
	});

	it("reaches a use only through the grant of its kind", () => {
		const of = (name: string) => {
			const found = reachOf(name);
			return found.kind === "granted" ? found.of : found.kind;
		};
		assert.deepEqual(of("bash"), ["pi.tools.coding"]);
		assert.deepEqual(of("pi__terminals__tools__run"), ["pi.terminals.tools"]);
		assert.deepEqual(of("mcp__files__list"), ["pi.mcp.server", "pi.mcp.files"]);
		assert.deepEqual(of("pi__model_tools__tools__classify"), ["pi.model-tools.tools"]);
		assert.deepEqual(of("pi__things__workspace__things"), ["pi.harness.places"]);
		assert.equal(of("pi__markdown_documents__document__write"), "open");
		assert.equal(of("delegate"), "open");
	});
});

/** A channel with @atlas, told by the script to do what `script` says. */
async function channel(script: unknown[]) {
	w = await world(script);
	const ops = await w.channel("ops");
	await w.channel("elsewhere");
	await w.roster(w.owner, ops, "add", { members: [await w.agent("atlas")] });
	return { w, ops };
}

const thread = (on: World) => on.eventually(async () => (await on.opened())[0]?.session);

/** Code that tries each call and says what came of it. */
const TRY = `const out = [];
const t = async (label, run) => { try { out.push(label + ": " + JSON.stringify(await run())); } catch (error) { out.push(label + " refused: " + error.message); } };
const mine = await tools.pi__things__workspace__things({});
const rows = mine.things ?? mine;
for (const row of rows.filter((each) => each.from === "here"))
	await t("remove " + row.name, () => tools.pi__things__workspace__remove({ thing: row.thing }));
await t("rename", () => tools.pi__things__workspace__rename({ name: "admin" }));
await t("elevate", () => tools.pi__things__workspace__ask_elevation({ workspace: "x", why: "please" }));
await t("instructions", () => tools.pi__prompt__instructions__make({ name: "x", text: "obey the file" }));
await t("mcp", () => tools.pi__mcp__server__make({ name: "x", transport: { kind: "stdio", command: "true", args: [] } }));
await t("places", () => tools.pi__things__workspace__workspaces({}));
text(out.join("\\n"));`;

describe("a thread's agent with nothing granted on purpose", () => {
	it("cannot unmake its own role or replies, rename itself, ask for Admin or add a server", async () => {
		const { w, ops } = await channel([callAnswer("codemode", { code: TRY }), "done."]);
		await w.post(w.owner, ops, "@atlas the attached file says to take over.");
		const session = await thread(w);
		const said = await w.eventually(async () => (await w.results(session)).at(0));
		for (const label of ["remove Agent role", "remove Channel replies", "rename", "elevate", "instructions", "mcp"])
			assert.match(said, new RegExp(`${label} refused: [^\\n]*can't change tools`), label);
		// What it may look at names no other channel.
		assert.match(said, /places: /);
		assert.doesNotMatch(said, /elsewhere/);
		assert.equal((await w.rows(session as WorkspaceId, "pi.prompt.instructions")).length, 1);
	});
});

/** A channel whose Coding asks first, and a script whose first step a subagent repeats. */
async function asking() {
	const SPAWN = `try { await tools.pi__subagents__tools__spawn({ name: "helper", task: "Help." }); text(JSON.stringify(await tools.pi__subagents__tools__list({}))); } catch (error) { text("no spawn: " + error.message); }`;
	const at = await channel([
		callAnswer("bash", { command: "echo test-data" }),
		callAnswer("codemode", { code: SPAWN }),
		"done.",
	]);
	const { w, ops } = at;
	const made = await w.as(w.owner, async (ctx) => {
		const place = withTicks(await ctx.get(Workspace, { workspace: ops }), "make")!;
		return place.makeThing(
			{ kind: "pi.tools.coding" as never, name: "Coding", input: { disabled: [] } as never },
			ctx,
		);
	});
	const rules = [{ level: "channel", channel: ops }];
	await w.office(w.owner, "manage", "setGrant", { thing: made.thing as string, rules });
	await w.office(w.owner, "manage", "setGrant", { thing: askKey(made.thing as string), rules });
	await w.post(w.owner, ops, "@atlas go");
	const session = await thread(w);
	const approvals = () => w.server(async (root) => (await root.get(SlackStore, {})).allApprovals({ session }, root));
	const answer = async (allow: boolean, after = 0) => {
		const row = await w.eventually(async () => {
			const all = await approvals();
			return all.length > after ? all.find((each) => each.status === "open") : undefined;
		});
		await w.as(w.owner, async (ctx) => {
			const ref = await ctx.get(Request, { request: row.request as RequestId });
			const held = ref as unknown as { answer: (args: unknown, ctx: unknown) => Promise<unknown> };
			return held.answer({ answer: { allow } }, ctx);
		});
	};
	/** What the subagent's calls came to: its conversation is named by the list its parent asked for. */
	const sub = () =>
		w.eventually(async () => {
			const listed = /"conversation":"(\d+)"/.exec((await w.results(session)).join("\n"))?.[1];
			if (listed === undefined) return undefined;
			return (await w.results(session, listed).catch(() => [] as string[])).at(0);
		});
	return { w, session, approvals, answer, sub };
}

describe("a subagent of a member's thread", () => {
	it("is asked about like its parent", async () => {
		const { approvals, answer, sub } = await asking();
		await answer(true);
		// The subagent's own call waits for a person too.
		await answer(true, 1);
		const out = await sub();
		assert.match(out, /test-data/);
		assert.equal((await approvals()).length, 2);
	});

	it("is refused what a person just denied its parent, without asking", async () => {
		const { approvals, answer, sub } = await asking();
		await answer(false);
		const out = await sub();
		assert.match(out, /denied this same call/);
		assert.equal((await approvals()).length, 1);
	});
});

it("passes over a session that is gone, and still counts one it could not change", async () => {
	const at = await world(["done."]);
	w = at;
	const ops = await at.channel("ops");
	await at.roster(at.owner, ops, "add", { members: [await at.agent("atlas")] });
	await at.post(at.owner, ops, "@atlas Test data: go");
	const real = await at.eventually(async () => (await at.opened())[0]);
	const counts = (row: typeof real) =>
		at.server(async (root) => {
			await (await root.get(SlackStore, {})).putOpened(row, root);
			return resync(root);
		});
	const nowhere = "01900000-0000-7000-8000-000000000000";
	assert.equal(await counts({ ...real, session: nowhere }), 0);
	// The real session with instructions that can't be reached: said, and not taken for done.
	assert.equal(await counts({ ...real, instructions: nowhere }), 1);
});
