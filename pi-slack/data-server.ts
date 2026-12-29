// A person's own data: what deleting a channel, an agent or a direct message removes, the removal, the cleanup after
// one done anywhere in Pi, and an export to plain files.
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	type Ctx,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { Footprint } from "./contract.ts";
import { reader, type Spoken } from "./dm-read.ts";
import { envLink } from "./env-server.ts";
import { folderIn, holds, notesScope, removeFiles, safeName } from "./files-server.ts";
import { asServer, type Runtime } from "./sessions.ts";
import { type ChannelRow, type Opened, SlackStore } from "./store.ts";

type At = Ctx<PiRoamPrincipal>;
export type What = { readonly kind: "channel" | "agent" | "dm" | "notes"; readonly id: string };

const person = (ctx: At) => {
	if (ctx.principal?.kind !== "person") throw forbidden("slack: for people");
	return ctx.principal;
};

/** The sessions whose rows go with `what`. A direct message is its person's alone. */
async function sessionsOf(ctx: At, what: What): Promise<Opened[]> {
	const who = person(ctx).person;
	const all = await (await ctx.get(SlackStore, {})).allOpened({}, ctx);
	if (what.kind === "channel") return all.filter((each) => each.channel === what.id);
	if (what.kind === "agent") return all.filter((each) => each.channel === "" && each.member === what.id);
	const dm = all.filter((each) => each.channel === "" && each.session === what.id && each.person === who);
	if (what.kind === "dm" && dm.length === 0) throw invalid("args", "slack: no such conversation of yours");
	return dm;
}

async function logged(ctx: At, row: ChannelRow | null) {
	const store = await ctx.get(SlackStore, {});
	if (row === null || row.log === "") return [];
	const all = [];
	for (let before = "~"; ; ) {
		const page = await store.older({ log: row.log as never, before }, ctx);
		all.push(...page.messages);
		const last = page.messages.at(-1);
		if (!page.more || last === undefined) return all.reverse();
		before = last.id;
	}
}

/** What a channel's id looks like; another person's notes are filed under `~` and their id, which is not one. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The channel's row, for someone who may read it now; the plugin's own rows don't ask. No row: nothing to read. */
async function readable(ctx: At, channel: string) {
	const row = await (await ctx.get(SlackStore, {})).channelOf({ channel }, ctx);
	if (row === null || (row.log !== "" && !(await holds(ctx, row, "read"))))
		throw forbidden("slack: not a channel of yours");
	return row;
}

async function said(ctx: At, session: string): Promise<Spoken[]> {
	const read = await reader(ctx, session);
	const all: Spoken[] = [];
	for (;;) {
		const page = await read();
		all.push(...page.said);
		if (!page.more) return all.reverse();
	}
}

/** What removing `what` takes with it, counted now. */
export async function footprint(ctx: At, what: What): Promise<Footprint> {
	const who = person(ctx).person;
	const store = await ctx.get(SlackStore, {});
	// A channel nobody has used yet has no row and loses nothing by being deleted; any other name is refused.
	if (what.kind === "channel" && !(ID.test(what.id) && (await store.channelOf({ channel: what.id }, ctx)) === null))
		await readable(ctx, what.id);
	const sessions = await sessionsOf(ctx, what);
	const ids = new Set(sessions.map((each) => each.session));
	const row = what.kind === "channel" ? await store.channelOf({ channel: what.id }, ctx) : null;
	const files = what.kind === "channel" ? await store.filesOf({ scope: what.id }, ctx) : [];
	const items = await store.allItems({ person: who }, ctx);
	const grants = await store.allGrants({}, ctx);
	const names = (rule: (typeof grants)[number]["rules"][number]) =>
		("channel" in rule && what.kind === "channel" && rule.channel === what.id) ||
		("member" in rule && what.kind === "agent" && rule.member === what.id);
	return {
		messages: (await logged(ctx, row)).length,
		threads: what.kind === "channel" ? sessions.length : 0,
		conversations: what.kind === "channel" ? 0 : sessions.length,
		files: files.length,
		inbox: items.filter((item) => ids.has(item.session)).length,
		grants: grants.filter((grant) => grant.rules.some(names)).length,
		channels:
			what.kind === "agent"
				? (await store.channels({}, ctx)).filter((each) => each.roster.members.some((id) => id === what.id)).length
				: 0,
	};
}

/**
 * Removes a channel, an agent or a direct message as its caller, so Pi's own permissions decide. What the plugin keeps
 * beside it goes through the `deleted` hooks, or here for a direct message.
 */
export async function remove(ctx: At, runtime: Runtime, pi: WorkspaceId, dataDir: string, what: What): Promise<void> {
	const sessions = await sessionsOf(ctx, what);
	const place = await ctx.get(Workspace, { workspace: pi });
	const held = ["move", "edit", "make", "manage", "write"]
		.map((tick) => withTicks(place, tick as never) as unknown as Record<string, unknown> | undefined)
		.find((each) => each !== undefined && (what.kind === "agent" ? "removeThing" : "removeWorkspace") in each) as
		| Record<"removeThing" | "removeWorkspace", (args: object, ctx: At) => Promise<unknown>>
		| undefined;
	if (held === undefined) throw forbidden("slack: you may not remove that");
	if (what.kind === "agent") {
		// Its direct messages first: without the member they would be nobody's.
		for (const each of sessions) await held.removeWorkspace?.({ workspace: each.session }, ctx);
		await forget(ctx, runtime, dataDir, { sessions: sessions.map((each) => each.session) });
		await held.removeThing({ thing: what.id }, ctx);
		return;
	}
	await held.removeWorkspace({ workspace: what.kind === "dm" ? sessions[0]!.session : what.id }, ctx);
	await forget(ctx, runtime, dataDir, {
		sessions: sessions.map((each) => each.session),
		...(what.kind === "channel" ? { channel: what.id } : {}),
	});
}

/** Removes the rows and file bytes that only meant something beside what is gone. Safe to repeat. */
export async function forget(
	ctx: At,
	runtime: Runtime,
	dataDir: string,
	gone: { readonly sessions?: readonly string[]; readonly channel?: string; readonly member?: string },
): Promise<void> {
	const store = await ctx.get(SlackStore, {});
	const { channel = "", member = "" } = gone;
	const sessions = [...(gone.sessions ?? [])];
	if (channel !== "") {
		await removeFiles(store, dataDir, await store.filesOf({ scope: channel }, ctx), ctx);
		for (const each of await store.allOpened({}, ctx)) if (each.channel === channel) sessions.push(each.session);
		const row = await store.channelOf({ channel }, ctx);
		for (const message of await logged(ctx, row))
			await store.setPin({ key: message.id, environment: "", channel: "" }, ctx);
	}
	// The environments plugin keeps which one each session uses.
	await asServer(runtime, ctx, async (root) => {
		const link = await envLink(root, runtime);
		for (const session of link === null ? [] : sessions)
			await link!.bind({ session, environment: null, channel: "", agent: "", mode: "off" }, root);
	});
	await store.forget({ sessions, channel, member }, ctx);
}

const stamp = (at: number) => new Date(at).toISOString().replace("T", " ").slice(0, 19);
/** A name a file may carry on macOS and Windows. */
const portable = (name: string) =>
	safeName(name)
		.replace(/[<>:"|?*]/g, "_")
		.replace(/[. ]+$/, "") || "file";

type Line = { readonly at: number; readonly from: string; readonly text: string; readonly thread?: string };

/** Writes a channel, a direct message or the caller's notes as Markdown, JSON and its files into the Pi's own folder. */
export async function exportData(ctx: At, dataDir: string, what: What, name: string) {
	const who = person(ctx);
	const store = await ctx.get(SlackStore, {});
	const lines: Line[] = [];
	let scope = "";
	if (what.kind === "channel") {
		scope = what.id;
		const row = await readable(ctx, what.id);
		for (const each of await logged(ctx, row)) lines.push({ at: each.at, from: each.author.name, text: each.text });
		for (const thread of await sessionsOf(ctx, what))
			for (const each of await said(ctx, thread.session))
				lines.push({ at: each.at, from: each.by?.name ?? thread.handle, text: each.text, thread: thread.session });
	} else if (what.kind === "dm") {
		const [dm] = await sessionsOf(ctx, what);
		for (const each of await said(ctx, dm!.session))
			lines.push({ at: each.at, from: each.by?.name ?? dm!.handle, text: each.text });
	} else if (what.kind === "notes") {
		scope = notesScope(who.person);
		for (let before = "~"; ; ) {
			const page = await store.notes({ person: who.person, before }, ctx);
			for (const each of page.notes) lines.push({ at: each.at, from: who.name, text: each.text });
			const last = page.notes.at(-1);
			if (!page.more || last === undefined) break;
			before = last.id;
		}
		lines.reverse();
	} else throw invalid("args", "slack: an agent has nothing to export");
	const files = scope === "" ? [] : (await store.filesOf({ scope }, ctx)).filter((each) => each.message !== "");
	const title = portable(name).slice(0, 60);
	const folder = join(dataDir, "isagi.slack-exports", `${title}-${stamp(Date.now()).replace(/[ :]/g, "-")}`);
	await mkdir(join(folder, "files"), { recursive: true, mode: 0o700 });
	const kept = [];
	for (const file of files) {
		const as = `${file.id}-${portable(file.name)}`;
		await copyFile(join(folderIn(dataDir), file.id), join(folder, "files", as));
		kept.push({ name: file.name, saved: `files/${as}`, size: file.size, message: file.message });
	}
	const block = (line: Line) => `**${line.from}** (${stamp(line.at)} UTC)\n\n${line.text}\n`;
	const main = lines.filter((line) => line.thread === undefined);
	const threads = [...new Set(lines.flatMap((line) => line.thread ?? []))];
	const markdown = [
		`# ${title}`,
		...main.map(block),
		...threads.flatMap((thread, at) => [
			`## Thread ${at + 1}`,
			...lines.filter((l) => l.thread === thread).map(block),
		]),
		...(kept.length === 0 ? [] : ["## Files", ...kept.map((file) => `- [${file.saved.slice(6)}](<${file.saved}>)`)]),
	].join("\n\n");
	await writeFile(join(folder, "conversation.md"), markdown, { mode: 0o600 });
	await writeFile(join(folder, "conversation.json"), JSON.stringify({ name, messages: lines, files: kept }, null, 2), {
		mode: 0o600,
	});
	return { folder, messages: lines.length, files: kept.length };
}
