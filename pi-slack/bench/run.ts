// biome-ignore-all lint/suspicious/noExplicitAny: a script reaching into contracts by name.
// `npm run bench`: seeds a temporary Pi and times what a person waits for, at 1k, 10k and 100k messages.
// SIZES, THREADS, LONG and OUT (a JSON file) narrow or keep a run. Never touches a real Pi.
import { writeFileSync } from "node:fs";
import {
	BACKGROUND_CONTEXT as context,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { openPage, owner, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { LogKind } from "../contract.ts";
import { SlackGate } from "../contract-live.ts";
import { openSession, say } from "../sessions.ts";
import { SlackStore } from "../store.ts";
import { pluginCopy } from "../test/copy.ts";
import { said } from "../test/seed.ts";
import { world } from "../test/world.ts";

const SIZES = (process.env.SIZES ?? "1000,10000,100000").split(",").map(Number);
const THREADS = Number(process.env.THREADS ?? 2000);
const LONG = Number(process.env.LONG ?? 2000);
const CHANNELS = 20;
const ITEMS = 5000;
const WORDS = "build deploy report flaky test queue index cache retry worker channel agent review".split(" ");

const out: Record<string, Record<string, number>> = {};
const note = (size: number | string, name: string, value: number) => {
	out[size] ??= {};
	out[size]![name] = Math.round(value * 10) / 10;
	console.log(`${size}\t${name}\t${out[size]![name]}`);
	if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(out, null, 1));
};
/** The median of `runs` timings of `fn`, in ms, after one untimed. */
async function timed(fn: () => Promise<unknown>, runs = 5) {
	await fn();
	const times: number[] = [];
	for (let i = 0; i < runs; i++) {
		const from = performance.now();
		await fn();
		times.push(performance.now() - from);
	}
	return times.sort((a, b) => a - b)[Math.floor(runs / 2)]!;
}

const page = await openPage(
	{
		plugins: [await pluginCopy(), TEST_MODEL_PROVIDER],
		as: (server, ctx) => owner(server, ctx),
		viewport: { width: 1440, height: 900, phone: false },
		colorScheme: "dark",
		ownServer: "seeds its own workspace",
	},
	context,
);
const w = await world(["ok."], page.server);
const channels: { id: WorkspaceId; log: string }[] = [];
for (let n = 0; n < CHANNELS; n++) {
	const id = await w.channel(`bench-${String(n).padStart(2, "0")}`);
	channels.push({ id, log: await w.logOf(id) });
}
const atlas = await w.agent("atlas");
const main = channels[0]!;
await w.roster(w.owner, main.id, "add", { members: [atlas] });
const made = await w.as(w.owner, async (ctx) => {
	const place = withTicks(await ctx.get(Workspace, { workspace: main.id }), "make")!;
	return place.makeThing({ kind: "pi.tools.coding" as never, name: "Coding", input: { disabled: [] } as never }, ctx);
});
const coding = made.thing as string;
const rules = [{ level: "channel", channel: main.id }];
await w.office(w.owner, "manage", "setGrant", { thing: coding, rules });

const agentRow = await w.server(async (root) =>
	(await root.get(SlackStore, {})).agent({ member: atlas as never }, root),
);
let from = performance.now();
const sessions: string[] = [];
await w.server(async (root) => {
	const store = await root.get(SlackStore, {});
	for (let n = 0; n < THREADS; n++) {
		const open = { channel: main.id, agent: agentRow!, person: w.owner.person, origin: "none", delegated: false };
		const { session } = await openSession(root, open);
		sessions.push(session);
		const each = { session, count: 2, first: 1, last: 2, people: [{ kind: "agent", name: "atlas" }] };
		await store.putSummary({ log: main.log as never, summary: each }, root);
		if (n % 200 === 199) console.log(`sessions ${n + 1} ${Math.round((performance.now() - from) / 1000)} s`);
	}
	for (let n = 0; n < ITEMS; n++)
		await store.putItem(
			{
				person: w.owner.person,
				item: {
					id: `item-${n}`,
					key: `item-${n}`,
					kind: "finished",
					at: (Date.now() - n * 1000) as never,
					agent: "atlas",
					channel: main.id,
					session: sessions[n % sessions.length]!,
					origin: "none",
					request: "",
					tool: "",
					outcome: "",
					resolved: 0 as never,
					read: true,
				},
			},
			root,
		);
});
note("seed", "sessions and items, s", (performance.now() - from) / 1000);

const long = sessions.at(-1)!;
from = performance.now();
await w.server(async (root) => {
	const author = { kind: "person" as const, person: w.owner.person, name: w.owner.name };
	// Two entries a turn: the input and the scripted answer.
	const conversation = (await root.get(AgentConversation, {
		session: long as never,
		conversation: "1" as never,
	})) as any;
	const last = async () => (await conversation.entries({ limit: 1, order: "descending" }, root)).items[0];
	for (let n = 0; n < LONG / 2; n++) {
		const before = (await last())?.id ?? 0;
		await say(root, long, `turn ${n}`, author, `long:${n}`);
		for (let i = 0; i < 4000; i++) {
			const entry = await last();
			if (entry !== undefined && entry.id > before && entry.model?.[0]?.role === "assistant") break;
			await new Promise((resolve) => setTimeout(resolve, 5));
		}
		if (n % 100 === 99) console.log(`turns ${n + 1} ${Math.round((performance.now() - from) / 1000)} s`);
	}
});
note("seed", "long thread, s", (performance.now() - from) / 1000);

const start = Date.now() - 200 * 86_400_000;
let seeded = 0;
for (const size of SIZES) {
	from = performance.now();
	while (seeded < size) {
		const batch = [];
		for (let i = 0; i < 50 && seeded < size; i++, seeded++) {
			const n = seeded;
			const words = [0, 1, 2, 3, 4].map((k) => WORDS[(n * 7 + k * 3 + k * k) % WORDS.length]);
			const text = `message ${n}: the ${words.join(" ")}${n % 9973 === 500 ? " zyzzyva" : ""}`;
			batch.push(said(w, channels[n % CHANNELS]!.log, start + n * 1000, text));
		}
		await Promise.all(batch);
		if (seeded % 5000 === 0) console.log(`messages ${seeded} ${Math.round((performance.now() - from) / 1000)} s`);
	}
	note(size, "seeding, s", (performance.now() - from) / 1000);

	const holding = <T>(fn: (read: any, write: any, ctx: any) => Promise<T>) =>
		w.as(w.owner, async (ctx) => {
			const ref = await ctx.get(LogKind.contract, { workspace: main.id, thing: main.log as never });
			return fn(withTicks(ref, "read"), withTicks(ref, "write"), ctx);
		});
	note(
		size,
		"open a channel, ms",
		await timed(() =>
			holding((read, _write, ctx) =>
				Promise.all([until(read.recent, () => true, ctx), until(read.threads, () => true, ctx)]),
			),
		),
	);
	const head = (await w.messages(main.log))[0]!.id;
	note(size, "load older, ms", await timed(() => holding((read, _w, ctx) => read.older({ before: head }, ctx))));
	let posted = 0;
	note(size, "post, ms", await timed(() => w.post(w.owner, main.id, `posted ${size} ${posted++}`)));
	const search = (query: string) => () =>
		w.office(w.owner, "read", "search", {
			query,
			zone: "UTC",
			channels: channels.map((each, n) => ({ id: each.id, name: `bench-${n}` })),
		});
	const day = new Date(start + 2 * 86_400_000).toISOString().slice(0, 10);
	for (const [name, query] of [
		["common word", "deploy"],
		["rare word", "zyzzyva"],
		["no match", "quokka"],
		["from: and date", `from:me before:${day}`],
	] as const) {
		try {
			note(size, `search ${name}, ms`, await timed(search(query), 3));
		} catch (error) {
			console.log(`search ${name}: ${String(error).slice(0, 200)}`);
		}
	}
}
const top = SIZES.at(-1)!;
note(
	top,
	"thread summary refresh (long thread), ms",
	await timed(() =>
		w.as(w.owner, async (ctx) => {
			const ref = await ctx.get(LogKind.contract, { workspace: main.id, thing: main.log as never });
			await withTicks(ref, "read")!.refresh({ sessions: [long] }, ctx);
		}),
	),
);
note(
	top,
	"gate check, ms",
	await timed(() =>
		w.server(async (root) => {
			const gate = (await root.get(SlackGate, { session: sessions[0] as never })) as any;
			return gate.check({ tool: "bash", digest: "" }, root);
		}),
	),
);
from = performance.now();
await w.office(w.owner, "manage", "setGrant", { thing: coding, rules: [] });
note(top, "resync after a grant change, s", (performance.now() - from) / 1000);

await page.open("/");
const app = `[...document.querySelectorAll("a, button")].find((e) => e.textContent.trim() === "Pi Slack")`;
await page.browser.wait(`${app} !== undefined || document.querySelector("[data-slack-nav]")`);
await page.browser.evaluate(`${app}?.click()`);
// First a channel with no threads, then back to the one with them, to tell the two apart.
for (const [name, label] of [
	["#bench-01", "page: channel without threads shows, ms"],
	["#bench-02", "page: a second one, warm, ms"],
] as const) {
	from = performance.now();
	await page.browser.click(`[data-slack-nav="${name}"]`);
	await page.browser.wait(
		`document.querySelector('[data-slack-nav="${name}"][aria-current="page"]') && document.querySelector("[data-slack-id]")`,
	);
	note(top, label, performance.now() - from);
}
from = performance.now();
await page.browser.click('[data-slack-nav="#bench-00"]');
await page.browser.wait(
	`document.querySelector('[data-slack-nav="#bench-00"][aria-current="page"]') && document.querySelector("[data-slack-thread-row], [data-slack-id]")`,
);
note(top, "page: channel shows, ms", performance.now() - from);
const rows = () => page.browser.evaluate<number>(`document.querySelectorAll("[data-slack-id]").length`);
const newestLoaded = () =>
	page.browser.evaluate<number>(`Number(document.querySelector("[data-slack-loaded]")?.dataset.slackLoaded ?? 0)`);
from = performance.now();
for (let n = 0; n < 45; n++) {
	const held = Math.max(await newestLoaded(), await rows());
	if (held >= 2000) break;
	const pressed = await page.browser.evaluate<boolean>(
		`(() => { const b = document.querySelector("[data-slack-older]") ?? [...document.querySelectorAll("button")].find((e) => e.textContent.trim() === "Load older"); b?.click(); return b !== undefined && b !== null; })()`,
	);
	if (!pressed) break;
	await page.browser.wait(
		`Math.max(Number(document.querySelector("[data-slack-loaded]")?.dataset.slackLoaded ?? 0), document.querySelectorAll("[data-slack-id]").length) > ${held}`,
	);
}
note(top, "page: load 2,000 messages, s", (performance.now() - from) / 1000);
note(top, "page: messages held", Math.max(await newestLoaded(), await rows()));
note(top, "page: message rows in the DOM", await rows());
note(top, "page: DOM elements", await page.browser.evaluate<number>(`document.getElementsByTagName("*").length`));
await page.browser.call("HeapProfiler.collectGarbage", {});
note(top, "page: JS heap, MB", (await page.browser.evaluate<number>(`performance.memory.usedJSHeapSize`)) / 1048576);
await page.close(context);
process.exit(0);
