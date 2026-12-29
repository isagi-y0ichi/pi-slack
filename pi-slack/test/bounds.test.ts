// Past a page of rows nothing is dropped: the newest session is still gated and reached by a grant change, an open
// approval shows behind many finished items, and the newest thread's summary shows.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { type EpochMs, sessionOf, until, Workspace, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import { openAndNewest } from "../bounded.ts";
import { ThreadKind } from "../contract.ts";
import { SlackDesk, SlackGate } from "../contract-live.ts";
import { askKey } from "../grants.ts";
import { type Opened, SlackStore } from "../store.ts";
import { type World, world } from "./world.ts";

let w: World;
after(() => w.close());

/** More rows than the old limit of 1,000, sorting before any real session. */
const MANY = 1100;
const old = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const filler = (n: number): Opened => ({
	session: old(n),
	channel: "gone",
	member: "nobody",
	handle: "nobody",
	person: "nobody",
	origin: "none",
	admin: false,
	delegated: false,
	instructions: "",
	hidden: [],
	posted: 0,
});

describe("past a page of rows", () => {
	it("keeps every open row and the newest of the rest, and says so", () => {
		const rows = [{ at: 1, open: true }, ...Array.from({ length: 600 }, (_, n) => ({ at: n + 2, open: false }))];
		const { rows: kept, more } = openAndNewest(rows, (row) => row.open, 500);
		assert.equal(kept.length, 501);
		assert.equal(more, true);
		assert.ok(kept.some((row) => row.open));
	});

	it("holds the newest session's call, and takes a grant away there", async () => {
		const file = join(mkdtempSync(join(tmpdir(), "slack-bounds-")), "ran");
		w = await world([callAnswer("bash", { command: `touch ${file}` }), "done."]);
		const ops = await w.channel("ops");
		const atlas = await w.agent("atlas");
		await w.roster(w.owner, ops, "add", { members: [atlas] });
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
		await w.server(async (root) => {
			const store = await root.get(SlackStore, {});
			for (let n = 0; n < MANY; n++) await store.putOpened(filler(n), root);
			// Grants of things long gone, more than the old limit, all sorting before the real ones.
			for (let n = 0; n < MANY; n++) await store.setGrant({ thing: old(n), rules: [] }, root);
			assert.equal((await store.allOpened({}, root)).length, MANY);
			assert.equal((await store.allGrants({}, root)).length, MANY + 2);
		});
		await w.post(w.owner, ops, "@atlas go");
		const opened = await w.eventually(async () => (await w.opened()).find((each) => each.member === atlas));
		const open = await w.eventually(async () =>
			w.server(async (root) =>
				(await (await root.get(SlackStore, {})).allApprovals({ session: opened.session }, root)).find(
					(each) => each.status === "open",
				),
			),
		);
		assert.equal(open.tool, "bash");
		assert.equal(existsSync(file), false);
		// The grant removal is brought to the newest session, past every older one.
		await w.office(w.owner, "manage", "setGrant", { thing: coding, rules: [] });
		const hidden = await w.eventually(async () =>
			(await w.opened()).find((each) => each.session === opened.session && each.hidden.includes(coding)),
		);
		assert.ok(hidden);
		assert.equal(existsSync(file), false);
	});

	it("refuses a session that carries the mark but has no readable record, and passes an unmarked one", async () => {
		const made = async (mark: boolean) =>
			w.as(w.owner, async (ctx) => {
				const pi = withTicks(await ctx.get(Workspace, { workspace: w.pi }), "make")!;
				const { workspace } = await pi.makeWorkspace(
					{ kind: "pi.sessions.session" as never, name: "s", input: {} },
					ctx,
				);
				const place = withTicks(await ctx.get(Workspace, { workspace }), "make")!;
				if (mark) await place.makeThing({ kind: ThreadKind.name, name: "Channel replies", input: {} }, ctx);
				return sessionOf(workspace);
			});
		const check = (session: string) =>
			w.server(async (root) => {
				const gate = (await root.get(SlackGate, { session: session as never })) as unknown as {
					check: (args: { tool: string; digest: string }, ctx: unknown) => Promise<{ ask: boolean }>;
				};
				return gate.check({ tool: "bash", digest: "d" }, root);
			});
		assert.equal((await check(await made(false))).ask, false);
		const marked = await made(true);
		await assert.rejects(() => check(marked));
	});

	it("keeps an open approval in the inbox behind many finished items", async () => {
		const person = w.owner.person;
		await w.server(async (root) => {
			const store = await root.get(SlackStore, {});
			const item = (n: number, kind: "approval" | "finished") => ({
				id: old(n),
				key: `${kind}:${old(n)}`,
				at: (n + 1) as EpochMs,
				kind,
				agent: "atlas",
				channel: "",
				session: old(n),
				origin: "",
				request: "",
				tool: "",
				outcome: "" as const,
				resolved: 0,
				read: false,
			});
			await store.putItem({ person, item: item(0, "approval") }, root);
			for (let n = 1; n <= MANY; n++) await store.putItem({ person, item: item(n, "finished") }, root);
		});
		const desk = await w.as(w.owner, async (ctx) => {
			const ref = await ctx.get(SlackDesk, { person: person as never });
			return { items: await until(ref.items, () => true, ctx), earlier: await until(ref.earlier, () => true, ctx) };
		});
		assert.ok(desk.items.some((each) => each.key === `approval:${old(0)}`));
		assert.equal(desk.earlier, true);
	});

	it("shows the newest thread's summary behind many older ones", async () => {
		const ops = (await w.server(async (root) => (await (await root.get(SlackStore, {})).channels({}, root))[0]))!;
		const summary = (n: number) => ({ session: old(n), count: 1, first: n, last: n, people: [] });
		await w.server(async (root) => {
			const store = await root.get(SlackStore, {});
			for (let n = 0; n < MANY; n++) await store.putSummary({ log: ops.log as never, summary: summary(n) }, root);
			await store.putSummary(
				{ log: ops.log as never, summary: { ...summary(0), session: `z${old(1)}`, count: 7 } },
				root,
			);
		});
		const all = (await w.summaries(ops.channel as WorkspaceId, ops.log)) as { count: number }[];
		assert.ok(all.length > MANY);
		assert.equal(all[0]!.count, 7);
	});
});
