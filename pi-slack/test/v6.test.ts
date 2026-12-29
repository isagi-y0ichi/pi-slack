// biome-ignore-all lint/suspicious/noExplicitAny: cases reach into contracts by name.
// Safe retries, one order whatever the clock does, incremental thread counts and what an agent may read of the files.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { PiRoamPrincipal, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { OrchestratorKind, ThreadKind } from "../contract.ts";
import { SlackFiles } from "../contract-files.ts";
import { fill, gapOf, WINDOW, windowOf } from "../feed.ts";
import { summarize } from "../sessions.ts";
import { following, SlackStore } from "../store.ts";
import { said } from "./seed.ts";
import { type World, world } from "./world.ts";

let w: World;
let ops: WorkspaceId;
let other: WorkspaceId;
let atlas: string;
let reviewer: string;
before(async () => {
	w = await world(["done."]);
	ops = await w.channel("ops");
	other = await w.channel("other");
	atlas = await w.agent("atlas");
	reviewer = await w.agent("reviewer");
	await w.roster(w.owner, ops, "add", { members: [atlas, reviewer] });
	await w.roster(w.owner, other, "add", { members: [atlas] });
});
after(() => w.close());

const post = (where: WorkspaceId, args: object) => w.call(w.owner, w.kinds.log, where, "write", "post", args);
const note = (args: object) => w.office(w.owner, "keep", "addNote", args);
const opened = async (member: string) => (await w.opened()).filter((each) => each.member === member);
const worker = (session: string) => ({ kind: "worker", session }) as PiRoamPrincipal;
const thread = (session: string, method: string, args: object = {}, who = worker(session)) =>
	w.call(who, ThreadKind, session as unknown as WorkspaceId, "write", method, args) as Promise<any>;

/** Puts `bytes` as a file of `scope`, answering its id. */
async function put(scope: WorkspaceId | "notes", name: string, bytes: string) {
	const log = scope === "notes" ? {} : { log: await w.logOf(scope) };
	const slot = (await w.as(w.owner, async (ctx) => {
		const ref = (await ctx.get(SlackFiles, { person: w.owner.person })) as any;
		return ref.start({ scope, name, size: Buffer.byteLength(bytes), ...log }, ctx);
	})) as { id: string; url: string };
	const url = new URL(slot.url.split("?")[0]!, `http://127.0.0.1:${w.t.port}`);
	const headers = { authorization: `Bearer ${w.t.token(w.owner)}` };
	assert.equal((await fetch(url, { method: "PUT", body: bytes, headers })).status, 200);
	return slot.id;
}

describe("a send repeated", () => {
	it("stores once and starts one thread, and refuses other words under the same number", async () => {
		const sends = [1, 2].map(() => post(ops, { text: "@atlas once", request: "r1" }));
		const [first, second] = await Promise.all(sends);
		assert.equal(first!.id, second!.id);
		assert.equal((await post(ops, { text: "@atlas once", request: "r1" })).id, first!.id);
		assert.equal((await w.messages(await w.logOf(ops))).filter((each) => each.text === "@atlas once").length, 1);
		assert.equal((await opened(atlas)).length, 1);
		await assert.rejects(() => post(ops, { text: "@atlas twice", request: "r1" }), /already used/);
		// The number is that channel's and that person's: another channel takes it.
		assert.notEqual((await post(other, { text: "plain", request: "r1" })).id, first!.id);
	});

	it("keeps one note, and one file binding", async () => {
		const file = await put("notes", "n.txt", "n");
		const args = { text: "keep me", files: [file], request: "n1" };
		assert.equal((await note(args)).id, (await note(args)).id);
		await assert.rejects(() => note({ ...args, text: "other" }), /already used/);
	});

	it("delegates once", async () => {
		const admin = (await opened(atlas))[0]!;
		const delegate = (task: string) =>
			w.call(worker(admin.session), OrchestratorKind, admin.session as unknown as WorkspaceId, "write", "delegate", {
				member: "reviewer",
				task,
				request: "1:call",
			}) as Promise<any>;
		assert.equal((await delegate("look")).thread, (await delegate("look")).thread);
		assert.equal((await opened(reviewer)).length, 1);
		await assert.rejects(() => delegate("something else"), /already used/);
	});
});

describe("the order of messages", () => {
	it("stays when the clock has gone back", async () => {
		const log = await w.logOf(other);
		await said(w, log, Date.now() + 86_400_000, "from a fast clock");
		const { id } = await post(other, { text: "after it" });
		const rows = await w.messages(log);
		assert.equal(rows[0]!.id, id);
		assert.equal(rows[1]!.text, "from a fast clock");
		assert.ok(rows[0]!.at >= rows[1]!.at);
		assert.equal(following("ffffffff-0000-7000-8000-00000000000f", "0"), "ffffffff-0000-7000-8000-000000000010");
	});

	it("counts what lies between two messages", async () => {
		const log = await w.logOf(other);
		const rows = await w.messages(log);
		const count = (await w.call(w.owner, w.kinds.log, other, "read", "missed", {
			after: rows.at(-1)!.id,
			before: rows[0]!.id,
		})) as unknown as { count: number };
		assert.equal(count.count, rows.length - 2);
	});

	it("finds holes, closes them and windows the rows", () => {
		const page = (...ids: string[]) => ids.map((id) => ({ id }));
		assert.equal(gapOf("3", page("5", "4", "3"), true), undefined);
		assert.equal(gapOf("3", page("9", "8"), false), undefined);
		const gap = gapOf("3", page("9", "8"), true)!;
		assert.deepEqual([gap.after, gap.before], ["3", "8"]);
		assert.equal(fill(gap, page("7", "6"), true)!.before, "6");
		assert.equal(fill(gap, page("4", "3"), true), undefined);
		const ids = Array.from({ length: 500 }, (_, n) => String(n).padStart(3, "0"));
		assert.deepEqual(windowOf(ids, null), { from: 500 - WINDOW, to: 500 });
		assert.deepEqual(windowOf(ids, "100"), { from: 100, to: 100 + WINDOW });
	});
});

describe("thread counts", () => {
	it("go on from the last counted entry, and start again when that entry is not there", async () => {
		const { session } = (await opened(atlas))[0]!;
		const count = () => w.server((root) => summarize(root, session, "atlas"));
		const first = await w.eventually(async () => {
			const found = await count();
			return found.count >= 2 && found;
		});
		assert.deepEqual(await count(), first);
		await w.server(async (root) => {
			const store = await root.get(SlackStore, {});
			const held = (await store.counted({ session }, root))!;
			await store.putCounted({ session, counted: { ...held, count: 99, stamp: 1 } }, root);
		});
		assert.deepEqual(await count(), first);
	});
});

describe("an agent reading attached files", () => {
	it("gets those of its channel from the asking message on, and nothing else", async () => {
		const early = await put(ops, "early.txt", "old");
		await post(ops, { text: "before", files: [early] });
		const asked = await put(ops, "asked.txt", "one\ntwo\nthree\n");
		await post(ops, { text: "@reviewer read", files: [asked] });
		const later = await put(ops, "big.txt", "x".repeat(50_000));
		await post(ops, { text: "more", files: [later] });
		const theirs = await put(other, "theirs.txt", "no");
		await post(other, { text: "there", files: [theirs] });
		const mine = await put("notes", "mine.txt", "private");
		await note({ text: "n", files: [mine] });
		const session = (await opened(reviewer)).at(-1)!.session;
		const { files } = await thread(session, "attached");
		assert.deepEqual(files.map((each: any) => each.name).sort(), ["asked.txt", "big.txt"]);
		assert.equal((await thread(session, "readAttached", { id: asked, line: 2, lines: 1 })).data, "two");
		const part = await thread(session, "readAttached", { id: later });
		assert.equal(part.data.length, 20_000);
		assert.equal(part.next, 20_000);
		assert.equal((await thread(session, "readAttached", { id: later, offset: 40_000 })).next, null);
		for (const id of [early, theirs, mine, "../secret"])
			await assert.rejects(() => thread(session, "readAttached", { id }), /no such file/);
		// Nobody else asks in its place: not a person, not another session's agent.
		await assert.rejects(() => thread(session, "attached", {}, w.owner));
		const another = (await opened(atlas))[0]!.session;
		await assert.rejects(() => thread(session, "attached", {}, worker(another)));
		// Out of the channel, out of its files.
		await w.roster(w.owner, ops, "remove", { member: reviewer });
		await assert.rejects(() => thread(session, "attached"), /member/);
	});
});
