// Search over the reader's own direct messages, and nobody else's.
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { say } from "../sessions.ts";
import { type World, world } from "./world.ts";

let w: World;
after(() => w.close());

describe("direct message search", () => {
	it("finds the reader's own words and the agent's, and nothing for anyone else", async () => {
		w = await world(["The giraffe is in the yard."]);
		const ops = await w.channel("ops");
		const atlas = await w.agent("atlas");
		const { session } = (await w.office(w.owner, "use", "openDm", { member: atlas })) as unknown as {
			session: string;
		};
		const author = { kind: "person" as const, person: w.owner.person as never, name: "Owner" };
		await w.server((root) => say(root, session, "where is the zebra", author, "one"));
		const find = async (who: Parameters<World["office"]>[0], query: string) => {
			const found = (await w.office(who, "read", "search", {
				query,
				zone: "UTC",
				channels: [{ id: ops, name: "ops" }],
			})) as unknown as { results: { channel: string; message: { text: string } }[] };
			return found.results;
		};
		await w.eventually(async () => (await find(w.owner, "giraffe")).length > 0);
		const texts = async (query: string) => (await find(w.owner, query)).map((each) => each.message.text);
		assert.deepEqual(await texts("zebra"), ["where is the zebra"]);
		assert.equal((await find(w.owner, "zebra"))[0]!.channel, `dm:${atlas}`);
		assert.deepEqual(await texts("in:@atlas from:me"), ["where is the zebra"]);
		assert.deepEqual(await texts("from:@atlas on:today"), ["The giraffe is in the yard."]);
		assert.deepEqual(await texts("in:#ops zebra"), []);
		assert.deepEqual(await texts("has:file zebra"), []);
		assert.deepEqual(await texts("before:today zebra"), []);
		// The sender block is not something anyone typed.
		assert.deepEqual(await texts("Owner"), []);
		const editor = await w.person("eddy", [w.pi], "editor");
		for (const query of ["zebra", "giraffe", "in:@atlas"]) assert.deepEqual(await find(editor, query), []);
	});
});
