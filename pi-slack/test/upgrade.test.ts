// Stores made by earlier releases (test/stores, each with open threads, a direct message and one tool granted by hand),
// opened by this one. They were made by running those releases, so they hold their real rows.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, Workspace, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testServer } from "@earendil-works/pi-roam/v1/testing";
import { SlackGate } from "../contract-live.ts";
import { VERSION } from "../plugin.ts";
import { toolRows } from "../sessions.ts";
import { SlackStore } from "../store.ts";
import { pluginCopy } from "./copy.ts";
import { environmentPlugins } from "./env.ts";
import { world } from "./world.ts";

/** A test Pi on a copy of the store release `version` left. */
async function reopen(version: string) {
	const dataDir = mkdtempSync(join(tmpdir(), "slack-store-"));
	const packed = fileURLToPath(new URL(`./stores/v${version}.tgz`, import.meta.url));
	// `tar` is part of macOS and of Windows 10 on.
	execFileSync("tar", ["-xzf", packed, "-C", dataDir]);
	const extra = version === "0.7.1" ? await environmentPlugins() : [];
	const t = await testServer({ plugins: [await pluginCopy(), ...extra, TEST_MODEL_PROVIDER], dataDir }, context);
	return world(["Test answer."], t, true);
}

/** What the server writes to the log while it runs. */
function hear() {
	const streams = [process.stdout, process.stderr];
	const writes = streams.map((stream) => stream.write);
	let text = "";
	for (const [at, stream] of streams.entries())
		stream.write = ((chunk: unknown, ...rest: never[]) => {
			text += String(chunk);
			return writes[at]!.call(stream, chunk as string, ...rest);
		}) as typeof stream.write;
	return {
		text: () => text,
		stop: () => {
			for (const [at, stream] of streams.entries()) stream.write = writes[at]!;
		},
	};
}

for (const version of ["0.4.3", "0.5.1", "0.6.1", "0.7.1"])
	describe(`a store made by ${version}`, () => {
		it("keeps its data, brings open sessions to the new defaults and refuses them what nobody granted", async () => {
			const logged = hear();
			const w = await reopen(version);
			try {
				const opened = await w.opened();
				assert.equal(opened.length, 3);
				const agents = await w.server(async (root) => (await root.get(SlackStore, {})).allAgents({}, root));
				assert.deepEqual(agents.map((agent) => agent.handle).sort(), ["atlas", "reviewer"]);
				const grants = await w.server(async (root) => (await root.get(SlackStore, {})).allGrants({}, root));
				assert.equal(grants.length, 1);
				const channel = opened.find((each) => each.channel !== "")!.channel as WorkspaceId;
				const said = await w.messages(await w.logOf(channel));
				assert.ok(said.some((message) => message.text === "@atlas Test data: hello"));

				await w.eventually(() =>
					w.server(async (root) => (await (await root.get(SlackStore, {})).reached({}, root)) === VERSION),
				);
				for (const each of opened) {
					const session = each.session as WorkspaceId;
					const shown = await w.server(async (root) =>
						(await toolRows(root, session)).filter((row) => !row.hidden).map((row): string => row.kind),
					);
					assert.ok(!shown.includes("pi.terminals.tools"), "terminals still offered");
					assert.ok(!shown.includes("pi.ports.forwards"), "ports still offered");
					// What a person had granted stays, to the members of that channel only.
					assert.equal(shown.includes("pi.tools.coding"), each.channel !== "", `coding in ${each.channel}`);

					// A session still showing a tool, as before the resync, is refused it all the same.
					await w.server(async (root) => {
						const place = withTicks(await root.get(Workspace, { workspace: session }), "hide")!;
						for (const row of await toolRows(root, session))
							if ((row.kind as string) === "pi.terminals.tools")
								await place.hideThing({ thing: row.thing, shown: true }, root);
					});
					const verdict = await w.as({ kind: "worker", session: session as never }, async (ctx) => {
						const gate = await ctx.get(SlackGate, { session: session as never });
						return gate.check({ tool: "pi__terminals__tools__run", digest: "d" }, ctx);
					});
					assert.match(verdict.block, /not been given/);
				}
			} finally {
				await w.close();
				logged.stop();
			}
			// A request type or a row this release declares differently from what was recorded is said in the log only.
			assert.doesNotMatch(logged.text(), /incompatible|supply migrations/);
		});
	});

describe("data a later release wrote", () => {
	it("is refused in words, and its stamp is left", async () => {
		const w = await world();
		try {
			const ops = await w.channel("ops");
			await w.server(async (root) => (await root.get(SlackStore, {})).setReached({ version: "99.0.0" }, root));
			await assert.rejects(() => w.post(w.owner, ops, "hello"), /written by release 99\.0\.0/);
			await assert.rejects(() => w.agent("atlas"), /written by release 99\.0\.0/);
			const stamp = await w.server(async (root) => (await root.get(SlackStore, {})).reached({}, root));
			assert.equal(stamp, "99.0.0");
		} finally {
			await w.close();
		}
	});
});
