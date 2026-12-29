// Who may call what: an agent's own worker, using every method a page has, is refused each one that decides anything.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { safeName } from "../files-server.ts";
import { SlackStore } from "../store.ts";
import { world } from "./world.ts";

it("an agent's worker can't grant, change members or agents, or write as a person", async () => {
	const w = await world(["done."]);
	try {
		const ops = await w.channel("ops");
		const atlas = await w.agent("atlas");
		const other = await w.agent("reviewer");
		await w.roster(w.owner, ops, "add", { members: [atlas] });
		await w.post(w.owner, ops, "@atlas Test data: go");
		const thread = await w.eventually(async () => (await w.opened())[0]);
		const agent = { kind: "worker", session: thread.session } as unknown as PiRoamPrincipal;
		const kept = () =>
			w.server(async (root) => {
				const store = await root.get(SlackStore, {});
				return JSON.stringify([
					await store.allAgents({}, root),
					await store.allGrants({}, root),
					await store.channels({}, root),
					await store.allPins({}, root),
				]);
			});
		const before = await kept();
		for (const [method, args] of [
			["setGrant", { thing: "x", rules: [{ level: "global" }] }],
			["openDm", { member: atlas }],
			["setEnvironment", { session: thread.session, environment: "", channel: "" }],
			["environments", {}],
			["dms", {}],
			["notes", {}],
			["addNote", { text: "a" }],
			["search", { query: "test", zone: "UTC", channels: [] }],
		] as const)
			for (const tick of ["read", "write", "manage"])
				await assert.rejects(w.office(agent, tick, method, args), `${tick} ${method}`);
		for (const [method, args] of [
			["add", { members: [other] }],
			["remove", { member: atlas }],
			["setAdmin", { member: atlas }],
		] as const)
			await assert.rejects(w.roster(agent, ops, method, args), method);
		assert.equal(await kept(), before);
	} finally {
		await w.close();
	}
});

it("a file's name can't hide or reorder what it says", () => {
	assert.equal(safeName("..\\a\u200b\u202egnp.exe\u2066\u0007"), "agnp.exe");
	assert.equal(safeName("\u{1F468}\u200d\u{1F4BB}.txt"), "\u{1F468}\u200d\u{1F4BB}.txt");
});
