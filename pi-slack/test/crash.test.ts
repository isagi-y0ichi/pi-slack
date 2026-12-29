// The process killed with SIGKILL in the middle of each piece of work, and a new one started on what it left: nothing
// is lost, doubled or stuck.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AgentConversation, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { TEST_MODEL_PROVIDER, testServer } from "@earendil-works/pi-roam/v1/testing";
import { folderIn } from "../files-server.ts";
import { SlackStore } from "../store.ts";
import { pluginCopy } from "./copy.ts";
import { CASES } from "./crash/cases.ts";
import { environmentPlugins } from "./env.ts";
import { type World, world } from "./world.ts";

const CHILD = fileURLToPath(new URL("./crash/child.ts", import.meta.url));

/** Runs the case in a process of its own until it kills itself; answers what it kept. */
async function crash(name: string): Promise<{ dataDir: string; ops: WorkspaceId }> {
	const out = join(mkdtempSync(join(tmpdir(), "slack-crash-")), "state.json");
	const child = spawn(
		process.execPath,
		["--disable-warning=ExperimentalWarning", "--import", "@earendil-works/pi-roam/v1/testing/register"].concat(
			CHILD,
			name,
			out,
		),
		{ stdio: "ignore" },
	);
	const ended = await new Promise<NodeJS.Signals | number | null>((resolve) =>
		child.on("exit", (code, signal) => resolve(signal ?? code)),
	);
	assert.ok(existsSync(out), `the step was never reached (${ended})`);
	return JSON.parse(readFileSync(out, "utf8"));
}

/** Kills the case, then starts a Pi on what it left. */
async function after(name: string, check: (w: World, ops: WorkspaceId) => Promise<void>) {
	const left = await crash(name);
	const extra = CASES[name]!.env ? await environmentPlugins() : [];
	const t = await testServer(
		{ plugins: [await pluginCopy(), ...extra, TEST_MODEL_PROVIDER], dataDir: left.dataDir },
		context,
	);
	const w = await world([], t, true);
	try {
		await check(w, left.ops);
	} finally {
		await w.close();
	}
}

type Entry = { readonly model?: { readonly role: string; readonly stopReason?: string }[] };

const store = <T>(w: World, read: (store: never, root: never) => Promise<T>) =>
	w.server(async (root) => read((await root.get(SlackStore, {})) as never, root as never));
const starts = (w: World) =>
	store(w, (it: { allStarts: (a: object, c: never) => Promise<unknown[]> }, root) => it.allStarts({}, root));
const logged = async (w: World, ops: WorkspaceId) => w.messages(await w.logOf(ops));

/** Every tag got one thread, each thread one answer in the channel, and nothing waits to be started. */
async function whole(w: World, ops: WorkspaceId, handles: readonly string[]) {
	const rows = await w.eventually(async () => {
		const all = await logged(w, ops);
		return all.filter((row) => row.author.kind === "agent").length >= handles.length ? all : undefined;
	});
	// Long enough for a second start or answer to show.
	await new Promise((resolve) => setTimeout(resolve, 2000));
	const after = await logged(w, ops);
	assert.deepEqual(
		after
			.filter((row) => row.author.kind === "agent")
			.map((row) => row.author.name)
			.sort(),
		handles,
	);
	assert.equal(after.length, rows.length);
	const asked = after.find((row) => row.text === "@atlas Test data: go")!;
	assert.deepEqual(asked.threads.map((thread) => thread.handle).sort(), handles);
	assert.equal((await w.opened()).length, handles.length);
	assert.deepEqual(await starts(w), []);
}

describe("killed with SIGKILL", () => {
	for (const [name, when] of [
		["posted", "after a message is stored, before its thread"],
		["opened", "after a thread's session is made, before its agent is told"],
		["published", "after an answer is in the channel, before the thread is marked"],
	] as const)
		it(`${when}: one thread, one answer`, () => after(name, (w, ops) => whole(w, ops, ["atlas"])));

	// Pi resumes the interrupted run itself. In a test Pi the model provider isn't up yet when it does, so the run ends
	// with an error in the thread (a real provider may differ): what matters is one input, and that a next word in the thread finishes it.
	it("after an agent is told, before the message says so: told once, and the thread goes on", () =>
		after("said", async (w, ops) => {
			const [thread, ...more] = await w.eventually(async () => {
				const all = await w.opened();
				return all.length > 0 && (await starts(w)).length === 0 ? all : undefined;
			});
			assert.equal(more.length, 0);
			const roles = () =>
				w.server(async (root) => {
					const found = await root.get(AgentConversation, {
						session: thread!.session as never,
						conversation: "1" as never,
					});
					const { entries } = found as unknown as {
						entries: (query: object, ctx: typeof root) => Promise<{ items: Entry[] }>;
					};
					const { items } = await entries({ limit: 50, order: "ascending" }, root);
					return items.flatMap((entry) => entry.model ?? []);
				});
			await w.eventually(async () => (await roles()).some((each) => each.role === "assistant"));
			const failed = (await roles()).filter((each) => each.stopReason === "error").length;
			if (failed > 0)
				await w.server(async (root) => {
					const control = await root.get(SessionControl, { session: thread!.session as never });
					await (control as unknown as { send: (args: object, ctx: typeof root) => Promise<unknown> }).send(
						{
							text: "Test data: again",
							requestId: "again",
							author: { kind: "person", person: w.owner.person, name: "Root" },
						},
						root,
					);
				});
			await whole(w, ops, ["atlas"]);
			assert.equal((await roles()).filter((each) => each.role === "user").length, failed > 0 ? 2 : 1);
		}));

	it("while the admin delegates: the delegated thread starts once", () =>
		after("delegated", (w, ops) => whole(w, ops, ["atlas", "reviewer"])));

	it("while a call is being asked about: the card is there to answer", () =>
		after("asking", async (w) => {
			const open = await w.eventually(async () => {
				const [thread] = await w.opened();
				const rows = await w.server(async (root) =>
					(await root.get(SlackStore, {})).allApprovals({ session: thread!.session }, root),
				);
				return rows.length > 0 ? rows : undefined;
			});
			assert.equal(open.length, 1);
			assert.equal(open[0]!.status, "open");
		}));

	for (const [name, when] of [
		["upload", "in the middle of an upload"],
		["uploaded", "after an upload's bytes land, before they are recorded"],
	] as const)
		it(`${when}: no half file stays`, () =>
			after(name, async (w) => {
				const folder = folderIn(w.t.dataDir);
				await w.eventually(async () => readdirSync(folder).length === 0);
				const rows = await w.server(async (root) => (await root.get(SlackStore, {})).allFiles({}, root));
				assert.deepEqual(rows, []);
			}));

	it("while a token is fetched: the Pi starts again and keeps its data", () =>
		after("token", async (w) => {
			const agents = await w.server(async (root) => (await root.get(SlackStore, {})).allAgents({}, root));
			assert.equal(agents.length, 2);
		}));
});
