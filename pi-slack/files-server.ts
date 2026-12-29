// Attached files: rows in the store, bytes in a folder of the Pi's data directory named by id alone, served only to
// those who may read the channel (notes: their person). Raster images show; everything else is saved, never rendered.
import { mkdir, open, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import {
	allow,
	type Ctx,
	constant,
	contribute,
	deny,
	epochNow,
	type FacetHost,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Http, type HttpRequest, type HttpResponse, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { LogKind } from "./contract.ts";
import { FILE_MAX, SlackFiles } from "./contract-files.ts";
import { slackPlugin } from "./plugin.ts";
import { step } from "./step.ts";
import { type ChannelRow, type FileRow, SlackStore } from "./store.ts";

const UPLOAD = slackPlugin.route("upload");
const FILE = slackPlugin.route("file");

/** The most files a person may hold unsent in one place, and how long an unsent one is kept. */
const UNSENT_MAX = 20;
const UNSENT_MS = 24 * 60 * 60 * 1000;

export const notesScope = (person: string) => `~${person}`;
export const folderIn = (dataDir: string) => join(dataDir, "isagi.slack-files");

/** Whether the caller of `ctx` holds `tick` on the channel's log. */
export async function holds(ctx: Ctx<PiRoamPrincipal>, row: ChannelRow, tick: "read" | "write"): Promise<boolean> {
	try {
		const log = await ctx.get(LogKind.contract, { workspace: row.channel as WorkspaceId, thing: row.log as never });
		return withTicks(log, tick) !== undefined;
	} catch {
		return false;
	}
}

/** Controls, and marks that are not seen or turn the reading direction; the joiner emoji are made with stays. */
const HIDDEN = /(?!\u200d)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** A name fit to show and to save under: the last part of what was given, without control characters. */
export function safeName(name: string): string {
	const last = name.split(/[/\\]/).at(-1) ?? "";
	const clean = last.replace(HIDDEN, "").replace(/^\.+/, "").trim();
	return clean.length > 150 ? clean.slice(-150) : clean || "file";
}

/** The raster type the bytes are, else a plain download: the name and the browser's claim count for nothing. */
export function sniff(head: Uint8Array): string {
	const text = Buffer.from(head.subarray(0, 12)).toString("latin1");
	if (text.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
	if (text.startsWith("\xff\xd8\xff")) return "image/jpeg";
	if (text.startsWith("GIF87a") || text.startsWith("GIF89a")) return "image/gif";
	if (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP") return "image/webp";
	return "application/octet-stream";
}

/** Removes `rows` and their bytes. */
export async function removeFiles(
	store: { dropFile: (args: { scope: string; id: string }, ctx: Ctx<PiRoamPrincipal>) => Promise<unknown> },
	dataDir: string,
	rows: readonly FileRow[],
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	for (const { scope, id } of rows) {
		await store.dropFile({ scope, id }, ctx);
		await rm(join(folderIn(dataDir), id), { force: true });
	}
}

/** Serves the files; answers how to find the data directory once the routes are up. */
export function serveFiles(host: FacetHost<PiRoamPrincipal>): () => string | undefined {
	let dataDir = (): string | undefined => undefined;
	host.serve(
		SlackFiles,
		({ person }, _principal, _admitted, self) => {
			const store = self.get(SlackStore, {});
			const signIns = self.get(SignIns, {});
			const runtime = self.registry(ServerRuntime);
			const mine = (context: unknown) => {
				const ctx = context as Ctx<PiRoamPrincipal>;
				const principal = ctx.principal;
				if (principal?.kind !== "person" || principal.person !== person) throw forbidden("slack: not yours");
				return { ctx, principal };
			};
			/** The store's scope of `asked`, refused unless the caller holds `tick` there. */
			const scopeOf = async (ctx: Ctx<PiRoamPrincipal>, asked: string, tick: "read" | "write", log?: string) => {
				if (asked === "notes") return notesScope(person);
				const kept = (await store.channelOf({ channel: asked }, ctx)) ?? undefined;
				// A channel nobody has written in yet has no row: the caller's log stands, once they hold it there.
				const fresh = log !== undefined && (kept === undefined || kept.log === "");
				const row = fresh ? { channel: asked, log, roster: kept?.roster ?? { members: [], admin: null } } : kept;
				if (row === undefined || row.log === "" || !(await holds(ctx, row, tick)))
					throw forbidden("slack: not a channel of yours");
				if (fresh) await store.setChannel(row, ctx);
				return row.channel;
			};
			const signed = async (ctx: Ctx<PiRoamPrincipal>, path: string, lasts?: "hour") => {
				const principal = mine(ctx).principal;
				if (principal.signIn === undefined) throw forbidden("slack: a file needs a sign-in");
				return (await signIns.urlToken({ signIn: principal.signIn, path, ...(lasts && { lasts }) }, ctx)).url;
			};
			return {
				start: async ({ scope: asked, name, size, log }, context) => {
					const { ctx } = mine(context);
					if (size > FILE_MAX) throw invalid("args", "slack: a file is at most 10 MB");
					const scope = await scopeOf(ctx, asked, "write", log);
					const rows = await store.filesOf({ scope }, ctx);
					const unsent = rows.filter((row) => row.message === "" && row.person === person);
					const old = unsent.filter((row) => row.at < epochNow() - UNSENT_MS);
					await removeFiles(store, runtime.value!.dataDir, old, ctx);
					if (unsent.length - old.length >= UNSENT_MAX) throw invalid("args", "slack: too many unsent files");
					const id = uuidv7();
					const row = { scope, id, person, message: "", name: safeName(name), size, mime: "", at: epochNow() };
					await store.putFile(row, ctx);
					return { id, url: await signed(ctx, `${UPLOAD}/${encodeURIComponent(asked)}/${id}`) };
				},
				list: async ({ scope: asked }, context) => {
					const { ctx } = mine(context);
					const scope = await scopeOf(ctx, asked, "read");
					return (await store.filesOf({ scope }, ctx))
						.filter((row) => row.message !== "")
						.map(({ id, message, name, size, mime, at }) => ({ id, message, name, size, mime, at }));
				},
				link: async ({ scope: asked, id }, context) => {
					const { ctx } = mine(context);
					await scopeOf(ctx, asked, "read");
					return { url: await signed(ctx, `${FILE}/${encodeURIComponent(asked)}/${id}`, "hour") };
				},
				drop: async ({ scope: asked, id }, context) => {
					const { ctx } = mine(context);
					const scope = await scopeOf(ctx, asked, "write");
					const row = await store.file({ scope, id }, ctx);
					if (row !== null && row.message === "" && row.person === person)
						await removeFiles(store, runtime.value!.dataDir, [row], ctx);
					return null;
				},
			};
		},
		{
			admit: ({ person }, principal) =>
				constant(
					principal.kind === "person" && principal.person === person
						? allow({ granted: [] })
						: deny("slack: a person's own"),
				),
		},
	);

	contribute(host, slackPlugin.id("file-routes"), (self) => {
		const store = self.get(SlackStore, {});
		const runtime = self.registry(ServerRuntime);
		dataDir = () => runtime.value?.dataDir;
		/** The row the address names, for a person who holds `tick` there now; else the status to answer. */
		const found = async (request: HttpRequest, ctx: Ctx<PiRoamPrincipal>, tick: "read" | "write") => {
			const principal = ctx.principal;
			if (principal?.kind !== "person") return 403;
			const { scope: asked = "", id = "" } = request.params;
			let scope = notesScope(principal.person);
			if (asked !== "notes") {
				const row = (await store.channelOf({ channel: asked }, ctx)) ?? undefined;
				if (row === undefined || !(await holds(ctx, row, tick))) return 403;
				scope = row.channel;
			}
			const row = await store.file({ scope, id }, ctx);
			return row === null ? 404 : { row, person: principal.person };
		};
		const upload = async (request: HttpRequest, ctx: Ctx<PiRoamPrincipal>): Promise<HttpResponse> => {
			const at = await found(request, ctx, "write");
			if (typeof at === "number") return { kind: "error", status: at };
			const { row, person } = at;
			if (row.person !== person || row.message !== "" || row.mime !== "") return { kind: "error", status: 403 };
			const folder = folderIn(runtime.value!.dataDir);
			await mkdir(folder, { recursive: true, mode: 0o700 });
			const part = join(folder, `${row.id}.${uuidv7()}.part`);
			const file = await open(part, "wx", 0o600);
			let size = 0;
			let head = Buffer.alloc(0);
			try {
				for await (const chunk of request.body(FILE_MAX)) {
					size += chunk.length;
					if (head.length < 12) head = Buffer.concat([head, chunk.subarray(0, 12)]);
					await file.write(chunk);
				}
				await file.close();
				if (size !== row.size) return { kind: "error", status: 400 };
				step("uploading");
				await rename(part, join(folder, row.id));
				step("uploaded");
				await store.putFile({ ...row, mime: sniff(head) }, ctx);
				return { kind: "json", value: {} };
			} finally {
				await file.close().catch(() => {});
				await rm(part, { force: true });
			}
		};
		const serve = async (request: HttpRequest, ctx: Ctx<PiRoamPrincipal>): Promise<HttpResponse> => {
			const at = await found(request, ctx, "read");
			if (typeof at === "number") return { kind: "error", status: at };
			const { row } = at;
			if (row.mime === "") return { kind: "error", status: 404 };
			const path = join(folderIn(runtime.value!.dataDir), row.id);
			return {
				kind: "bytes",
				mime: row.mime,
				size: row.size,
				download: row.name,
				...(row.mime.startsWith("image/") ? { inline: true as const } : {}),
				read: async (offset, length) => {
					const file = await open(path, "r");
					try {
						const { bytesRead, buffer } = await file.read(Buffer.alloc(length), 0, length, offset);
						return buffer.subarray(0, bytesRead);
					} finally {
						await file.close();
					}
				},
			};
		};
		self.contribute(Http, {
			routes: {
				[`PUT ${UPLOAD}/:scope/:id`]: { handler: (request, ctx) => upload(request, ctx as Ctx<PiRoamPrincipal>) },
				[`GET ${FILE}/:scope/:id`]: { handler: (request, ctx) => serve(request, ctx as Ctx<PiRoamPrincipal>) },
			},
		});
	});
	return () => dataDir();
}
