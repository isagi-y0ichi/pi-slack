// A person's own data: exported to plain files, counted before it goes, and gone with everything beside it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testServer } from "@earendil-works/pi-roam/v1/testing";
import { folderIn } from "../files-server.ts";
import { SlackStore } from "../store.ts";
import { pluginCopy } from "./copy.ts";
import { type World, world } from "./world.ts";

let w: World;
let ops: string;
let atlas: string;
let dm: string;
before(async () => {
	w = await world(["Test answer."]);
	const channel = await w.channel("ops");
	ops = channel;
	atlas = await w.agent("atlas");
	await w.roster(w.owner, channel, "add", { members: [atlas] });
	await w.post(w.owner, channel, "@atlas Test data: go");
	await w.eventually(async () => (await w.messages(await w.logOf(channel))).length > 1);
	dm = ((await w.office(w.owner, "manage", "openDm", { member: atlas })) as unknown as { session: string }).session;
	await w.office(w.owner, "manage", "addNote", { text: "Test note" });
	const rules = [
		{ level: "channel", channel: ops },
		{ level: "agent", member: atlas },
	];
	await w.office(w.owner, "manage", "setGrant", { thing: "test-thing", rules });
});
after(() => w.close());

const rows = () =>
	w.server(async (root) => {
		const store = await root.get(SlackStore, {});
		return {
			channels: (await store.channels({}, root)).map((row) => row.channel as string),
			opened: await store.allOpened({}, root),
			grants: await store.allGrants({}, root),
			items: await store.allItems({ person: w.owner.person }, root),
		};
	});
const footprint = (kind: string, id: string) =>
	w.office(w.owner, "read", "footprint", { kind, id }) as unknown as Promise<Record<string, number>>;

it("exports a channel and notes as Markdown and JSON", async () => {
	for (const [kind, id, words] of [
		["channel", ops, "Test data: go"],
		["notes", "", "Test note"],
	] as const) {
		const out = (await w.office(w.owner, "read", "export", { kind, id, name: "a/../b:*?" })) as unknown as {
			folder: string;
			messages: number;
		};
		assert.ok(out.folder.startsWith(join(w.t.dataDir, "isagi.slack-exports")));
		assert.ok(out.messages > 0);
		assert.ok(readFileSync(join(out.folder, "conversation.md"), "utf8").includes(words));
		assert.ok(JSON.parse(readFileSync(join(out.folder, "conversation.json"), "utf8")).messages.length > 0);
	}
});

it("counts what goes, then removes a direct message, an agent and a channel with what was beside them", async () => {
	const channel = await footprint("channel", ops);
	assert.deepEqual([channel.threads, channel.messages, channel.grants], [1, 2, 1]);
	const agent = await footprint("agent", atlas);
	assert.deepEqual([agent.conversations, agent.channels, agent.grants], [1, 1, 1]);
	await assert.rejects(footprint("dm", "nothing"));

	await w.office(w.owner, "manage", "remove", { kind: "dm", id: dm });
	await w.eventually(async () => (await rows()).opened.length === 1);

	await w.office(w.owner, "manage", "remove", { kind: "agent", id: atlas });
	await w.eventually(async () => (await rows()).grants[0]?.rules.length === 1);

	await w.office(w.owner, "manage", "remove", { kind: "channel", id: ops });
	await w.eventually(async () => {
		const left = await rows();
		return !left.channels.includes(ops) && left.opened.length === 0 && left.items.length === 0;
	});
	assert.equal((await rows()).grants[0]!.rules.length, 0);
	const files = folderIn(w.t.dataDir);
	assert.deepEqual(existsSync(files) ? readdirSync(files) : [], []);
});

it("the files script copies out and back, and replaces nothing", () => {
	const at = mkdtempSync(join(tmpdir(), "slack-backup-"));
	const [pi, kept, fresh] = ["pi", "kept", "fresh"].map((name) => join(at, name)) as [string, string, string];
	mkdirSync(folderIn(pi), { recursive: true });
	writeFileSync(join(folderIn(pi), "one"), "first");
	writeFileSync(join(folderIn(pi), "two.part"), "half");
	const script = fileURLToPath(new URL("../scripts/files-backup.mjs", import.meta.url));
	const run = (...args: string[]) => execFileSync(process.execPath, [script, ...args]);
	run("backup", pi, kept);
	mkdirSync(folderIn(fresh), { recursive: true });
	writeFileSync(join(folderIn(fresh), "one"), "newer");
	run("restore", kept, fresh);
	assert.deepEqual(readdirSync(folderIn(fresh)), ["one"]);
	assert.equal(readFileSync(join(folderIn(fresh), "one"), "utf8"), "newer");
	assert.throws(() => run("restore", join(at, "nothing"), fresh));
});

it("keeps everything while the plugin is off, and has it again when it is back", async () => {
	const first = await world(["Test answer."]);
	const channel = await first.channel("kept");
	await first.roster(first.owner, channel, "add", { members: [await first.agent("atlas")] });
	await first.post(first.owner, channel, "Test data: stays");
	const { dataDir } = first.t;
	await first.t.stop(context);
	const plugin = await pluginCopy();
	const without = await testServer({ plugins: [TEST_MODEL_PROVIDER], dataDir }, context);
	await without.stop(context);
	const back = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER], dataDir }, context);
	const again = await world([], back, true);
	try {
		const rows = await again.messages(await again.logOf(channel));
		assert.deepEqual(
			rows.map((row) => row.text),
			["Test data: stays"],
		);
	} finally {
		await again.close();
	}
});
