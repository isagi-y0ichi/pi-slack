// Attached files on a whole Pi: who may put and read them, the limits, hostile files and deletion.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { PiRoamPrincipal, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { FILE_MAX, SlackFiles } from "../contract-files.ts";
import { type World, world } from "./world.ts";

let w: World;
let ops: WorkspaceId;
before(async () => {
	w = await world();
	ops = await w.channel("ops");
});
after(() => w.close());

type Methods = Record<string, (args: unknown, ctx: unknown) => Promise<never>>;
type Answered = { readonly id: string; readonly url: string };
const files = <T = Answered>(
	who: PiRoamPrincipal,
	method: string,
	args: unknown,
	person = (who as { person: string }).person,
) =>
	w.as(who, async (ctx) => {
		const ref = (await ctx.get(SlackFiles, { person: person as never })) as unknown as Methods;
		return ref[method]!(args, ctx);
	}) as Promise<T>;
// A test principal's sign-in is no real one, so its signed address can't be followed here (the page test does): the
// same route is asked with a bearer token of the person instead.
const at = (url: string) => new URL(url.split("?")[0]!, `http://127.0.0.1:${w.t.port}`);
const as = (who: PiRoamPrincipal) => ({ authorization: `Bearer ${w.t.token(who)}` });
/** Puts `bytes` as `name` in `scope`, answering the slot and the upload's status. */
async function put(who: PiRoamPrincipal, scope: string, name: string, bytes: Uint8Array | string, size?: number) {
	const data = Buffer.from(bytes);
	const log = scope === "notes" ? {} : { log: await w.logOf(ops) };
	const slot = await files(who, "start", { scope, name, size: size ?? data.length, ...log });
	const answer = await fetch(at(slot.url), { method: "PUT", body: data, headers: as(who) });
	return { id: slot.id as string, url: slot.url as string, status: answer.status };
}
const get = async (who: PiRoamPrincipal, scope: string, id: string) =>
	fetch(at((await files(who, "link", { scope, id })).url), { headers: as(who) });
const post = (who: PiRoamPrincipal, text: string, ids: string[]) =>
	w.call(who, w.kinds.log, ops, "write", "post", { text, files: ids });

const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");

describe("attached files", () => {
	it("shows raster images and saves everything else, whatever its name says", async () => {
		const sent = [
			["a.png", PNG],
			["page.html", "<script>alert(1)</script>"],
			["pic.svg", '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'],
			["fake.png", "<html><script>alert(1)</script>"],
			["../../etc/pass\nwd", "x"],
		] as const;
		const ids: string[] = [];
		for (const [name, bytes] of sent) {
			const one = await put(w.owner, ops, name, bytes);
			assert.equal(one.status, 200);
			ids.push(one.id);
		}
		await post(w.owner, "", ids);
		const listed = (await files(w.owner, "list", { scope: ops })) as { id: string; name: string }[];
		assert.deepEqual(listed.map((each) => each.name).sort(), ["a.png", "fake.png", "page.html", "passwd", "pic.svg"]);
		for (const [index, id] of ids.entries()) {
			const answer = await get(w.owner, ops, id);
			assert.equal(answer.status, 200);
			assert.equal(answer.headers.get("x-content-type-options"), "nosniff");
			const disposition = answer.headers.get("content-disposition") ?? "";
			if (index === 0) {
				assert.equal(answer.headers.get("content-type"), "image/png");
				assert.ok(disposition.startsWith("inline"));
				assert.match(answer.headers.get("content-security-policy") ?? "", /sandbox/);
			} else {
				assert.equal(answer.headers.get("content-type"), "application/octet-stream");
				assert.ok(disposition.startsWith("attachment"), disposition);
			}
			await answer.arrayBuffer();
		}
	});

	it("holds the size and count limits on the server", async () => {
		await assert.rejects(() => files(w.owner, "start", { scope: ops, name: "big", size: FILE_MAX + 1 }));
		// The server stops reading and hangs up: on Windows the answer may be lost to that, never the refusal.
		const lie = await put(w.owner, ops, "lie", Buffer.alloc(FILE_MAX + 1), 1).catch(() => undefined);
		if (lie !== undefined) assert.equal(lie.status, 413);
		const kept = (await files(w.owner, "list", { scope: ops })) as unknown as { name: string }[];
		assert.ok(!JSON.stringify(kept).includes('"lie"'), "nothing of it is kept");
		assert.equal((await put(w.owner, ops, "short", "abc", 5)).status, 400);
		const ids: string[] = [];
		for (let n = 0; n < 6; n++) ids.push((await put(w.owner, ops, `f${n}`, "x")).id);
		await assert.rejects(() => post(w.owner, "six", ids));
		await post(w.owner, "five", ids.slice(0, 5));
		await assert.rejects(() => post(w.owner, "again", ids.slice(0, 1)));
	});

	it("is read and put only by those who may in the channel", async () => {
		const one = await put(w.owner, ops, "secret.txt", "s3");
		await post(w.owner, "here", [one.id]);
		const viewer = await w.person("vera", [ops], "viewer");
		assert.equal((await get(viewer, ops, one.id)).status, 200);
		await assert.rejects(() => files(viewer, "start", { scope: ops, name: "n", size: 1 }));
		const outsider = await w.person("olga", [], "viewer");
		await assert.rejects(() => files(outsider, "list", { scope: ops }));
		await assert.rejects(() => files(outsider, "link", { scope: ops, id: one.id }));
		// The route itself refuses no sign-in and a person who may not read, and no one asks as someone else.
		const url = (await files(w.owner, "link", { scope: ops, id: one.id })).url as string;
		assert.notEqual((await fetch(at(url))).status, 200);
		assert.equal((await fetch(at(url), { headers: as(outsider) })).status, 403);
		await assert.rejects(() => files(viewer, "link", { scope: ops, id: one.id }, w.owner.person));
	});

	it("keeps a note's files its person's alone, and deletes them with it", async () => {
		const one = await put(w.owner, "notes", "mine.txt", "m");
		const note = (await w.office(w.owner, "keep", "addNote", { text: "", files: [one.id] })) as unknown as {
			id: string;
		};
		assert.equal((await get(w.owner, "notes", one.id)).status, 200);
		const editor = await w.person("eddy", [ops], "editor");
		assert.deepEqual(await files(editor, "list", { scope: "notes" }), []);
		assert.equal((await get(editor, "notes", one.id)).status, 404);
		const upload = `/x/isagi.slack/upload/notes/${one.id}`;
		assert.equal((await fetch(at(upload), { method: "PUT", body: "z", headers: as(editor) })).status, 404);
		await assert.rejects(() => files(editor, "list", { scope: `~${w.owner.person}` }));
		const folder = async () => {
			return readdirSync(join(w.t.dataDir, "isagi.slack-files"));
		};
		assert.ok((await folder()).includes(one.id));
		await w.office(w.owner, "keep", "deleteNote", { id: note.id });
		assert.ok(!(await folder()).includes(one.id));
		assert.deepEqual(await files(w.owner, "list", { scope: "notes" }), []);
	});
});
