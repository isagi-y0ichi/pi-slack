// Test data for the page tests and their screenshots: a channel named #test-data whose messages lie on several days.
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import { SlackStore } from "../store.ts";
import type { World } from "./world.ts";

export const SCRIPT = [
	callAnswer("delegate", { member: "reviewer", task: "Test task: check the seeded report." }),
	"Test reply from the scripted model.",
];

/** Writes a person's message as if sent at `at`; the id sorts by that time. */
export async function said(w: World, log: string, at: number, text: string) {
	const hex = Math.floor(at).toString(16).padStart(12, "0");
	const id = `${hex.slice(0, 8)}-${hex.slice(8)}-7000-8000-${Math.random().toString(16).slice(2, 14).padEnd(12, "0")}`;
	const author = { kind: "person" as const, name: w.owner.name, person: w.owner.person };
	await w.server(async (root) => {
		const store = await root.get(SlackStore, {});
		await store.add({ log: log as never, message: { id, at: at as never, author, text, threads: [] } }, root);
	});
}

export async function seed(w: World) {
	const channel = await w.channel("test-data");
	const members = [await w.agent("atlas"), await w.agent("reviewer"), await w.agent("log-hunter")];
	await w.roster(w.owner, channel, "add", { members });
	const log = await w.logOf(channel);
	const day = 86_400_000;
	const now = Date.now();
	await said(w, log, now - 3 * day, "Test data: the report for this week is in the shared folder.");
	await said(w, log, now - 3 * day + 60_000, "Test data: a second message a minute later, under one header.");
	await said(w, log, now - day, "Test data: yesterday's run finished without errors.");
	// One through the log's own method, which also tells search where this channel's log is.
	await w.post(w.owner, channel, "Test data: today's message, written through the log.");
	return { channel, log };
}
