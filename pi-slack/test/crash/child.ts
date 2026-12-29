// A test Pi that does one thing and is killed with SIGKILL at a named step of it. Run by crash.test.ts, which starts a
// new Pi on what this one left. argv: the case's name, and the file to write what the test needs to read.
import { writeFileSync } from "node:fs";
import {
	BACKGROUND_CONTEXT as context,
	Request,
	type RequestId,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import { SlackFiles } from "../../contract-files.ts";
import { askKey } from "../../grants.ts";
import { SlackStore } from "../../store.ts";
import { environment, environmentPlugins, fake } from "../env.ts";
import { type World, world } from "../world.ts";
import { CASES } from "./cases.ts";

const [name = "", out = ""] = process.argv.slice(2);
const at = CASES[name]!;
const state: Record<string, unknown> = {};

/** Kills this process, after keeping what the test needs, the `count`th time `step` is reached. */
function killAt(symbol: string, step: string, count = 1) {
	let seen = 0;
	(globalThis as { [key: symbol]: unknown })[Symbol.for(symbol)] = (reached: string) => {
		if (reached !== step || ++seen < count) return;
		writeFileSync(out, JSON.stringify(state));
		process.kill(process.pid, "SIGKILL");
	};
}

const service = at.env ? await fake() : undefined;
const w: World = await world(
	at.script.map((each) => (typeof each === "string" ? each : callAnswer(each.tool, each.args))),
	undefined,
	false,
	at.env ? await environmentPlugins() : [],
);
state.dataDir = w.t.dataDir;
const ops = await w.channel("ops");
const atlas = await w.agent("atlas");
await w.roster(w.owner, ops, "add", { members: [atlas, await w.agent("reviewer")] });
state.ops = ops;

if (at.coding) {
	const made = await w.as(w.owner, async (ctx) =>
		withTicks(await ctx.get(Workspace, { workspace: ops }), "make")!.makeThing(
			{ kind: "pi.tools.coding" as never, name: "Coding", input: { disabled: [] } as never },
			ctx,
		),
	);
	const rules = [{ level: "channel", channel: ops }];
	await w.office(w.owner, "manage", "setGrant", { thing: made.thing as string, rules });
	await w.office(w.owner, "manage", "setGrant", { thing: askKey(made.thing as string), rules });
}

killAt("isagi.slack.step", at.step, at.count);

if (name === "upload" || name === "uploaded") {
	// The route needs the channel's log, which the first post makes.
	await w.post(w.owner, ops, "Test data: a first message");
	const log = await w.logOf(ops);
	const slack = await w.as(w.owner, async (ctx) =>
		(await ctx.get(SlackFiles, { person: w.owner.person })).start({ scope: ops, name: "a.txt", size: 4, log }, ctx),
	);
	await fetch(new URL(slack.url.split("?")[0]!, `http://127.0.0.1:${w.t.port}`), {
		method: "PUT",
		body: "abcd",
		headers: { authorization: `Bearer ${w.t.token(w.owner)}` },
	});
} else if (name === "token") {
	killAt("isagi.environments.step", "token");
	await environment(w, service!, "stage-demo");
} else {
	await w.post(w.owner, ops, "@atlas Test data: go");
	if (at.approve) {
		const row = await w.eventually(async () => {
			const all = await w.opened();
			if (all.length === 0) return undefined;
			const rows = await w.server(async (root) =>
				(await root.get(SlackStore, {})).allApprovals({ session: all[0]!.session }, root),
			);
			return rows.find((each) => each.status === "open");
		});
		await w.as(w.owner, async (ctx) => {
			const ref = await ctx.get(Request, { request: row.request as RequestId });
			const held = ref as unknown as { answer: (args: unknown, ctx: unknown) => Promise<unknown> };
			return held.answer({ answer: { allow: true } }, ctx);
		});
	}
}
// The step was never reached: the test says so.
await new Promise((resolve) => setTimeout(resolve, 20_000));
await w.t.close(context);
process.exit(3);
