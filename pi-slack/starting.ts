// The server's work that must finish once, whatever happens to the caller or the process: starting a tagged agent's
// thread, and posting its answer. What is to be started is written with the message that asked for it, so a start cut
// short is finished at the next start of the Pi. Every part may run again: each is keyed.
import { createHash } from "node:crypto";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { type Ctx, epochNow, type PiRoamPrincipal, type Static, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { TEXT_MAX, type Thread } from "./contract.ts";
import type { Run } from "./contract-live.ts";
import { bindEnvironment } from "./env-server.ts";
import { folderIn, removeFiles } from "./files-server.ts";
import { notify } from "./live-server.ts";
import { control, openSession, type Runtime, say, summarize } from "./sessions.ts";
import { step } from "./step.ts";
import { type Opened, SlackStore, type Start } from "./store.ts";

type Root = Ctx<PiRoamPrincipal>;

/** The starts under way in this process, across reloads of the plugin: a resume leaves them alone. */
const BUSY = Symbol.for("isagi.slack.starting");
const held = globalThis as { [BUSY]?: Map<string, Promise<Thread>> };
held[BUSY] ??= new Map();
const busy = held[BUSY];

export const sentOf = (request: string | undefined, content: unknown) =>
	request === undefined
		? {}
		: { request: { id: request, digest: createHash("sha256").update(JSON.stringify(content)).digest("hex") } };

/** The run a thread was opened for, as the Work tab shows it. */
function runOf(opened: Opened, text: string, by: string, parent: string): Run {
	const task = text.trim().split("\n")[0]!.slice(0, 200);
	const { session, handle, channel, origin } = opened;
	return { session, handle, channel, origin, task, by, parent, started: epochNow(), ended: 0 };
}

/** Keeps what thread `session` holds beside its channel's log; one that can't be read keeps what it had. */
export async function record(root: Root, log: string, session: string, handle: string): Promise<void> {
	try {
		const summary = await summarize(root, session, handle);
		if (summary.count > 0) await (await root.get(SlackStore, {})).putSummary({ log: log as never, summary }, root);
	} catch (error) {
		console.warn(`slack: a thread not read: ${String(error)}`);
	}
}

/**
 * Starts the thread `start` asks for, or finishes starting it: one session, told once, noted once. Throws when it can't
 * be opened now; the start then stays written.
 */
export function startThread(root: Root, runtime: Runtime, start: Static<typeof Start>): Promise<Thread> {
	const under = busy.get(start.key);
	if (under !== undefined) return under;
	const run = begin(root, runtime, start).finally(() => busy.delete(start.key));
	busy.set(start.key, run);
	return run;
}

async function begin(root: Root, runtime: Runtime, start: Static<typeof Start>): Promise<Thread> {
	const store = await root.get(SlackStore, {});
	const { key, log, message, channel, handle, parent } = start;
	const had = await store.startedAs({ key }, root);
	let opened = had === "" ? null : await store.opened({ session: had }, root);
	if (opened === null) {
		const row = await store.channelOf({ channel }, root);
		const agent = await store.agent({ member: start.member as never }, root);
		// Removed since: it is told nothing.
		if (agent === null || row?.roster.members.includes(agent.id) !== true)
			return give(root, start, { handle, session: null });
		opened = await openSession(
			root,
			{
				channel: channel as WorkspaceId,
				agent,
				person: start.person as never,
				origin: message,
				delegated: parent !== "",
			},
			key,
		);
	}
	step("opened");
	const session = opened.session;
	// The thread's environment: the one sent with the message, or for a delegated one its parent's and no other.
	const pin =
		parent === ""
			? { environment: start.environment, channel: start.environmentChannel }
			: await store.pin({ key: parent }, root);
	if (pin !== null && pin.environment !== "") await store.setPin({ ...pin, key: session }, root);
	// Before the first word: a thread with none says so.
	await bindEnvironment(root, runtime, opened);
	if ((await store.allRuns({ session }, root)).length === 0)
		await store.putRun(runOf(opened, start.task, start.by, parent), root);
	const author =
		parent === ""
			? { kind: "person" as const, person: start.person as never, name: start.by }
			: { kind: "agent" as const, session: parent as never, name: start.by };
	const told = await say(root, session, start.told, author, key);
	step("said");
	await record(root, log, session, handle);
	const thread = { handle, session: session as never };
	await store.addThread({ log: log as never, id: message, thread }, root);
	// Not taken: it stays to be said again.
	if (told) await store.dropStart({ key }, root);
	return thread;
}

/** Gives up on a start: the message says the agent has no thread. */
export async function give(root: Root, start: Static<typeof Start>, thread: Thread): Promise<Thread> {
	const store = await root.get(SlackStore, {});
	await store.addThread({ log: start.log as never, id: start.message, thread }, root);
	await store.dropStart({ key: start.key }, root);
	return thread;
}

/** Posts the thread's newest answer to its channel, once. */
export async function publish(root: Root, session: string): Promise<void> {
	const store = await root.get(SlackStore, {});
	const opened = await store.opened({ session }, root);
	if (opened === null || opened.channel === "") return;
	const log = (await store.channelOf({ channel: opened.channel }, root))?.log;
	if (log === undefined || log === "") return;
	let answers: readonly { readonly at: number; readonly text: string }[];
	try {
		({ answers } = await (await control(root, opened.session)).answer({ entries: 100 }, root));
	} catch (error) {
		// Pi ended this session's work (archived or removed): it can't be read, now or at the next start.
		if (String(error).includes("sessions: this session's work ended")) return;
		throw error;
	}
	await record(root, log, opened.session, opened.handle);
	const last = answers.at(-1);
	if (last === undefined || last.at <= opened.posted) return;
	const text = last.text.length > TEXT_MAX ? `${last.text.slice(0, TEXT_MAX - 1)}…` : last.text;
	const author = { kind: "agent" as const, session: opened.session as never, name: opened.handle };
	const args = { log: log as never, author, text, person: opened.session, scope: "", files: [] };
	// Appended before the thread is marked, and keyed by the answer's time: stopped between, it is not posted twice.
	await store.append({ ...args, ...sentOf(`answer:${last.at}`, [text]) }, root);
	step("appended");
	await store.updateOpened({ ...opened, posted: last.at }, root);
	// The answer's own time keys it: each answer is one item.
	await notify(root, opened, { key: `finished:${opened.session}`, kind: "finished" });
}

/** Removes what an upload or a delete cut short left: half-written parts, and bytes no row names. */
async function sweepFiles(root: Root, dataDir: string, before: number): Promise<void> {
	const store = await root.get(SlackStore, {});
	// Listed before the rows are read: a file listed had its row written first.
	const names = await readdir(folderIn(dataDir)).catch(() => [] as string[]);
	const rows = await store.allFiles({}, root);
	const known = new Set(rows.map((row) => row.id));
	for (const name of names)
		if (!known.has(name)) await rm(join(folderIn(dataDir), name), { force: true, recursive: true });
	// An upload this process never finished has no type; an unsent file a day old was left behind.
	const day = 24 * 60 * 60 * 1000;
	const left = rows.filter(
		(row) => row.message === "" && ((row.mime === "" && row.at < before) || row.at < before - day),
	);
	await removeFiles(store, dataDir, left, root);
}

/** Finishes what a stop cut short, as of `before`, when this process began to serve. */
export async function resume(root: Root, runtime: Runtime, before: number): Promise<void> {
	const store = await root.get(SlackStore, {});
	await sweepFiles(root, runtime.value.dataDir, before);
	for (const start of await store.allStarts({}, root)) {
		if (start.at >= before) continue;
		try {
			await startThread(root, runtime, start);
		} catch (error) {
			console.warn(`slack: no thread for @${start.handle}: ${String(error)}`);
			await give(root, start, { handle: start.handle, session: null });
		}
	}
	for (let from = "~"; ; ) {
		const page = await store.openedPage({ before: from }, root);
		for (const each of page.rows)
			if (each.channel !== "")
				await publish(root, each.session).catch((error) =>
					console.warn(`slack: an answer not posted: ${String(error)}`),
				);
		const last = page.rows.at(-1);
		if (!page.more || last === undefined) return;
		from = last.session;
	}
}
