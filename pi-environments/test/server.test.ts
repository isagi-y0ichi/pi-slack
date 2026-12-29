// A whole Pi: the thing, its secret, the agent's tools and the approval, and that no token or key is written anywhere
// a person, an agent or a log can read it.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { format } from "node:util";
import { BACKGROUND_CONTEXT as context, type ThingId } from "@earendil-works/pi-roam/v1";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import { EnvStore } from "../store.ts";
import { leaks } from "./leaks.ts";
import { type World, world } from "./world.ts";

const call = (tool: string, environment: string, service?: string) =>
	callAnswer(tool, { environment, ...(service === undefined ? {} : { service }) });

const SCRIPT = [
	call("env_services_status", "stage-demo", "billing"),
	call("env_services_restart", "stage-demo", "billing"),
	"done.",
];

let w: World;
const logged: string[] = [];
const originals = { log: console.log, warn: console.warn, error: console.error, info: console.info };

before(async () => {
	for (const name of Object.keys(originals) as (keyof typeof originals)[])
		console[name] = (...args: unknown[]) => {
			logged.push(format(...args));
			originals[name](...args);
		};
	w = await world(SCRIPT);
});
after(async () => {
	Object.assign(console, originals);
	await w.close();
});

async function files(folder: string): Promise<string[]> {
	const found: string[] = [];
	for (const entry of await readdir(folder, { withFileTypes: true })) {
		const at = join(folder, entry.name);
		if (entry.isDirectory()) found.push(...(await files(at)));
		else if (entry.isFile()) found.push(at);
	}
	return found;
}

/** Every file of the server's data directory that holds `secret` in any form. */
async function written(secret: string): Promise<string[]> {
	const found: string[] = [];
	for (const file of await files(w.t.dataDir)) {
		const bytes = await readFile(file).catch(() => Buffer.alloc(0));
		if (leaks(bytes.toString("latin1"), secret).length > 0) found.push(file);
	}
	return found;
}

describe("an environment on a Pi", () => {
	let stage = "";

	test("its key is write only, a test fetches a token, and agents can't change it", async () => {
		stage = await w.ready("stage-demo");
		const view = await w.view(stage);
		assert.deepEqual(view.saved, ["key"]);
		assert.deepEqual(leaks(JSON.stringify(view), w.fake.key), []);
		const result = await w.edit(stage, (held, ctx) => held.test({}, ctx));
		assert.equal(result.message, "Got a token. GET /health answered 200.");
		assert.ok((await w.view(stage)).validUntil > Date.now());
		const session = await w.session("agent-side");
		await assert.rejects(
			w.edit(stage, (held, ctx) => held.removeSecret({ name: "key" }, ctx), { kind: "worker", session } as never),
		);
		await assert.rejects(w.environment("stage-demo"), /taken/);
		await assert.rejects(w.environment("CON\\aux"), /lowercase/);
		await assert.rejects(
			w.edit(stage, (held, ctx) => held.set(w.config("stage-demo", { production: true, change: "allow" }), ctx)),
			/Production/,
		);
	});

	test("plugin code asks through Link; an echoed header comes back redacted", async () => {
		w.fake.on.add("echo");
		const answer = await w.link((link, ctx) =>
			link.request({ environment: "stage-demo", method: "GET", path: "/api/services", by: "deploys" }, ctx),
		);
		w.fake.on.delete("echo");
		assert.match(answer.body, /redacted/);
		for (const token of w.fake.tokens()) assert.deepEqual(leaks(JSON.stringify(answer), token), []);
		await assert.rejects(
			w.link((link, ctx) =>
				link.request({ environment: "stage-demo", method: "GET", path: "/a/../b", by: "deploys" }, ctx),
			),
			/path is not allowed/,
		);
	});

	/** A session whose tools use `environment` under `mode`, told to go. */
	const started = async (environment: string | null, mode = "allow") => {
		const session = await w.session(`run-${Math.random().toString(36).slice(2)}`);
		if (environment !== null)
			await w.link((link, ctx) => link.bind({ session, environment, channel: "ops", agent: "atlas", mode }, ctx));
		await w.say(session, "go");
		return session;
	};
	const finished = (session: string) =>
		w.eventually(async () => {
			const said = await w.transcript(session);
			return said.includes("done.") ? said : undefined;
		});
	const asked = (session: string) =>
		w.eventually(async () =>
			w.server(async (root) =>
				(await (await root.get(EnvStore, {})).calls({ session }, root)).find((row) => row.request !== ""),
			),
		);
	const restarts = () => w.fake.services.get("billing")!.restarts;
	const clean = (text: string) => {
		for (const secret of [w.fake.key, ...w.fake.tokens()]) assert.deepEqual(leaks(text, secret), []);
	};

	test("a read runs, a change waits for a person, and the audit names who approved", async () => {
		const before = restarts();
		const session = await started(stage);
		const row = await asked(session);
		await new Promise((resolve) => setTimeout(resolve, 500));
		assert.equal(restarts(), before, "nothing sent while it waits");
		// The session's own worker is not a person.
		await assert.rejects(w.answer(row.request, true, { kind: "worker", session } as never));
		await w.answer(row.request, true);
		const said = await finished(session);
		assert.equal(restarts(), before + 1);
		assert.match(said, /degraded|healthy/);
		clean(said);
		const audit = await w.audit(stage);
		const entry = audit.find((each) => each.tool === "services.restart")!;
		assert.deepEqual(
			[entry.agent, entry.channel, entry.method, entry.path, entry.status, entry.by],
			["atlas", "ops", "POST", "/api/services/billing/restart", 200, w.owner.name],
		);
	});

	test("denied, or the environment changed while waiting: nothing is sent", async () => {
		const before = restarts();
		const denied = await started(stage);
		await w.answer((await asked(denied)).request, false);
		assert.match(await finished(denied), /did not approve/);
		const changed = await started(stage);
		const row = await asked(changed);
		await w.edit(stage, (held, ctx) => held.set(w.config("stage-demo", { healthPath: "/health" }), ctx));
		await w.answer(row.request, true);
		assert.match(await finished(changed), /changed after a person was asked/);
		assert.equal(restarts(), before);
	});

	test("the stricter rule wins; no environment, another one and Off say so plainly", async () => {
		const before = restarts();
		await w.edit(stage, (held, ctx) => held.set(w.config("stage-demo", { change: "allow" }), ctx));
		const free = await finished(await started(stage, "allow"));
		assert.match(free, /restarted/);
		assert.equal(restarts(), before + 1);
		// The environment allows both and the grant asks: the read and the change are each asked about.
		const grant = await started(stage, "ask");
		const first = (await asked(grant)).request;
		await w.answer(first, false);
		const second = await w.eventually(async () =>
			w.server(async (root) =>
				(await (await root.get(EnvStore, {})).calls({ session: grant }, root)).find(
					(row) => row.request !== "" && row.request !== first,
				),
			),
		);
		await w.answer(second.request, false);
		await finished(grant);
		assert.equal(restarts(), before + 1);
		const none = await finished(await started(null));
		assert.match(none, /No environment was picked/);
		const off = await finished(await started(stage, "off"));
		assert.match(off, /turned off/);
		const other = await w.ready("prod-demo", { production: true, change: "ask" });
		const elsewhere = await finished(await started(other));
		assert.match(elsewhere, /may only use the environment/);
		assert.equal(restarts(), before + 1);
		assert.deepEqual(await w.audit(other), []);
		for (const said of [free, none, off, elsewhere]) clean(said);
	});

	test("a key removed stops the tools, in our own words", async () => {
		await w.edit(stage, (held, ctx) => held.removeSecret({ name: "key" }, ctx));
		const said = await finished(await started(stage));
		assert.match(said, /Can't get a token\. The secret/);
		const view = await w.view(stage);
		assert.match(view.error, /not saved/);
		assert.deepEqual(view.saved, []);
		clean(said);
	});

	test("removing it removes its secret", async () => {
		const gone = await w.ready("short-lived");
		const handle = await w.server(async (root) => {
			const store = await root.get(EnvStore, {});
			return (await store.get({ id: gone }, root))!.handles.key!;
		});
		await w.as(w.owner, async (ctx) => {
			const { Workspace, withTicks } = await import("@earendil-works/pi-roam/v1");
			const place = withTicks(await ctx.get(Workspace, { workspace: w.pi }), "move") as unknown as {
				removeThing: (args: { thing: string }, ctx: unknown) => Promise<unknown>;
			};
			await place.removeThing({ thing: gone }, ctx);
		});
		await w.eventually(async () =>
			w.server(async (root) => (await (await root.get(EnvStore, {})).get({ id: gone }, root)) === null),
		);
		await assert.rejects(
			w.server(async (root) => (await root.get(Secrets, {})).get({ thing: gone as ThingId, token: handle }, root)),
		);
	});

	test("no token and no key is in any file of the data directory or any log line", async () => {
		for (const secret of [w.fake.key, ...w.fake.tokens()]) {
			assert.deepEqual(await written(secret), [], "written to disk");
			assert.deepEqual(leaks(logged.join("\n"), secret), [], "logged");
		}
		// The search itself works: the environment's name is found there.
		assert.notDeepEqual(await written("stage-demo"), []);
		assert.ok(context);
	});
});
