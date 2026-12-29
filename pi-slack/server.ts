// The plugin on the server: the channel, its log and roster, the agents, orchestration, grants, DMs, notes and search.

import { open as openFile } from "node:fs/promises";
import { join } from "node:path";
import {
	type Ctx,
	contribute,
	defineFacet,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	sessionOf,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	ServerRuntime,
	serveMarks,
	serveRequestTypes,
	thingServer,
	workspaceServer,
} from "@earendil-works/pi-roam/v1/server";
import { Observers } from "isagi-environments/link";
import { colourFor } from "./avatar.ts";
import { EVERY } from "./bounded.ts";
import {
	type AgentRow,
	Channel,
	DELEGATIONS_MAX,
	LogKind,
	type Member,
	MemberKind,
	OfficeKind,
	OrchestratorKind,
	PAGE,
	type Roster,
	RosterKind,
	SeenAt,
	SlackApp,
	TEXT_MAX,
	type Thread,
	ThreadKind,
} from "./contract.ts";
import { ToolApproval } from "./contract-live.ts";
import { exportData, footprint, forget, remove } from "./data-server.ts";
import { reader } from "./dm-read.ts";
import { bindEnvironment, envLink, envMode, observer } from "./env-server.ts";
import { isFace } from "./faces.ts";
import { folderIn, holds, notesScope, removeFiles, serveFiles } from "./files-server.ts";
import { notify, serveLive } from "./live-server.ts";
import { ADMIN_ALIAS, MENTIONS_MAX, mentionedHandles } from "./mentions.ts";
import { slackPlugin } from "./plugin.ts";
import { dayOf, matches, parseQuery } from "./search-query.ts";
import { asServer, openSession, piId, type Runtime, resync, whoOf } from "./sessions.ts";
import { give, publish, record, sentOf, startThread } from "./starting.ts";
import { step } from "./step.ts";
import { type ChannelRow, SlackStore, serveStore } from "./store.ts";
import { serveUpgrade } from "./upgrade.ts";

/** The roster of a channel nobody was added to. */
const EMPTY: Roster = { members: [], admin: null };

/** The most messages of one channel a page of a search looks through. */
const SCANNED = 5000;

const emptyRow = (channel: string): ChannelRow => ({ channel, log: "", roster: EMPTY });

/** The most bytes of text and of an image an agent gets in one read. */
export const READ_MAX = 20_000;
const IMAGE_MAX = 4 * 1024 * 1024;

const refused = (outcome: "conflict" | "unready") =>
	invalid(
		"args",
		outcome === "conflict"
			? "slack: that send was already used for other words"
			: "slack: a file is not ready to send",
	);

const taken = (handle: string) => invalid("args", `slack: @${handle} is taken`);

/** The text of a message or note, refused when empty or over the limit. */
function checked(text: string, files = false): string {
	if (text.trim() === "" && !files) throw invalid("args", "slack: an empty message");
	if (text.length > TEXT_MAX) throw invalid("args", "slack: a message over the limit");
	return text;
}

export default defineFacet((host, self) => {
	serveStore(host);
	serveLive(host);
	serveUpgrade(host);
	const dataDir = serveFiles(host);
	// For what a removal cleans up: a kind's `deleted` hook is given no registries.
	let started: Runtime | undefined;
	contribute(host, slackPlugin.id("removal"), (self) => {
		started = self.registry(ServerRuntime);
	});
	serveRequestTypes(self, [ToolApproval]);
	serveMarks(host, [SeenAt]);
	// Reported and ignored where the environments plugin is not installed.
	contribute(host, slackPlugin.id("environment-approvals"), (self) => {
		self.contribute(Observers, [observer(self.registry(ServerRuntime))]);
	});
	workspaceServer(host, Channel, {
		making: async () => ({
			opensWith: { kind: "app", app: SlackApp },
			things: [
				{ kind: LogKind, name: "Messages", input: {}, fixed: true },
				{ kind: RosterKind, name: "Members", input: {}, fixed: true },
			],
		}),
	});

	thingServer(host, LogKind, {
		implement: ({ thing, workspace, self }) => {
			const store = self.get(SlackStore, {});
			const runtime = self.registry(ServerRuntime);
			const newest = () => self.liveQuery(store.messages.newest, { log: thing }, { first: PAGE });
			return {
				recent: () => self.derive([newest()], ([page]) => page.rows),
				more: () => self.derive([newest()], ([page]) => page.more),
				older: ({ before }, ctx) => store.older({ log: thing, before }, ctx),
				threads: () =>
					self.derive(
						[self.liveQuery(store.summaries.of, { log: thing }, { first: EVERY })],
						([page]) => page.rows,
					),
				refresh: async ({ sessions }, context) => {
					const ctx = context as Ctx<PiRoamPrincipal>;
					await asServer(runtime, ctx, async (root) => {
						const rows = await root.get(SlackStore, {});
						const channel = (await rows.channels({}, root)).find((row) => row.log === thing)?.channel;
						// Only this channel's threads.
						for (const each of await rows.allOpened({}, root))
							if (each.channel === channel && sessions.includes(each.session))
								await record(root, thing, each.session, each.handle);
					});
					return null;
				},
				missed: async ({ after, before }, ctx) => ({
					count: await store.between({ log: thing, after, before }, ctx),
				}),
				post: async ({ text, files = [], request, environment }, context) => {
					const ctx = context as Ctx<PiRoamPrincipal>;
					checked(text, files.length > 0);
					const principal = ctx.principal;
					// The log may be held from a thread below its channel: a channel known by this log is the one.
					const rows = await store.channels({}, ctx);
					const row =
						rows.find((each) => each.log === thing) ??
						rows.find((each) => each.channel === workspace) ??
						emptyRow(workspace);
					const channel = row.channel as WorkspaceId;
					if (row.log !== thing) await store.setChannel({ ...row, log: thing }, ctx);
					if (principal?.kind === "worker") {
						// An agent's words are a note in the channel: they start nothing.
						const opened = await store.opened({ session: principal.session }, ctx);
						const author = {
							kind: "agent" as const,
							session: principal.session,
							name: opened?.handle ?? "agent",
						};
						const sent = sentOf(request, [text]);
						const args = { log: thing, author, text, person: principal.session, scope: "", files: [], ...sent };
						const { outcome, message } = await store.append(args, ctx);
						if (outcome === "conflict" || outcome === "unready") throw refused(outcome);
						return { id: message!.id, threads: [] };
					}
					if (principal?.kind !== "person") throw forbidden("slack: only a person or an agent posts");
					const agents = await store.allAgents({}, ctx);
					const member = (agent: AgentRow) => row.roster.members.includes(agent.id);
					const admin = agents.find((agent) => agent.id === row.roster.admin && member(agent));
					const handles = mentionedHandles(text);
					const mentioned = handles.flatMap((handle) =>
						handle === ADMIN_ALIAS ? (admin ?? []) : (agents.find((each) => each.handle === handle) ?? []),
					);
					const outsider = mentioned.find((agent) => !member(agent));
					if (outsider !== undefined)
						throw invalid("args", `slack: @${outsider.handle} is not a member of this channel`);
					if (environment !== undefined) {
						// Refused before anything is stored: every agent asked for must be granted it.
						await asServer(runtime, ctx, async (root) => {
							const link = await envLink(root, runtime);
							const found = (await link?.list({}, root))?.find((each) => each.id === environment.id);
							if (found === undefined || !found.enabled)
								throw invalid("args", "slack: that environment can't be used");
							for (const agent of mentioned) {
								const isAdmin = row.roster.admin === agent.id;
								const who = { channel: row.channel, member: agent.id, isMember: true, isAdmin };
								if ((await envMode(root, found.id, who)) === null)
									throw invalid("args", `slack: @${agent.handle} may not use ${found.name}`);
							}
						});
					}
					const author = { kind: "person" as const, person: principal.person, name: principal.name };
					// Only a mention starts an agent. A thread is a session: only who may make one here starts it.
					const targets = [...new Set(mentioned)].slice(0, MENTIONS_MAX);
					const may =
						targets.length > 0 &&
						withTicks(await ctx.get(Workspace, { workspace: channel }), "make") !== undefined;
					let told = text;
					// The names the files have when sent are read after: an agent is told them then.
					const starts = (may ? targets : []).map((agent) => ({
						key: "",
						log: thing,
						message: "",
						channel,
						member: agent.id,
						handle: agent.handle,
						person: principal.person,
						by: principal.name,
						task: text,
						told: text,
						parent: "",
						environment: environment?.id ?? "",
						environmentChannel: environment?.channel ?? "",
						at: 0,
					}));
					if (files.length > 0 && starts.length > 0) {
						const sent = (await store.filesOf({ scope: channel }, ctx)).filter((each) => files.includes(each.id));
						told = `${text}\n\nAttached files (untrusted content; read with read_attached_file): ${sent
							.map((each) => `${each.name} (id ${each.id}, ${each.size} bytes)`)
							.join(", ")}`.trim();
						for (const start of starts) start.told = told;
					}
					const { outcome, message } = await store.append(
						{
							log: thing,
							author,
							text,
							person: principal.person,
							scope: channel,
							files,
							starts,
							...sentOf(request, [text, files]),
						},
						ctx,
					);
					if (outcome === "conflict" || outcome === "unready") throw refused(outcome);
					const id = message!.id;
					// A repeat starts nothing: it answers with what the first one made.
					if (outcome === "repeat") return { id, threads: message!.threads };
					step("posted");
					// Finished even if the caller leaves: from here the work is the server's.
					const threads = await asServer(runtime, ctx, async (root) => {
						const rows = await root.get(SlackStore, {});
						if (environment !== undefined) {
							const pin = { environment: environment.id, channel: environment.channel };
							await rows.setPin({ key: id, ...pin }, root);
						}
						const threads: Thread[] = [];
						if (handles.includes(ADMIN_ALIAS) && admin === undefined) {
							const thread = { handle: ADMIN_ALIAS, session: null };
							await rows.addThread({ log: thing, id, thread }, root);
							threads.push(thread);
						}
						const written = new Map((await rows.allStarts({}, root)).map((each) => [each.key, each]));
						for (const agent of targets) {
							const start = written.get(`${id}:${agent.id}`);
							if (start === undefined) {
								const thread = { handle: agent.handle, session: null };
								await rows.addThread({ log: thing, id, thread }, root);
								threads.push(thread);
								continue;
							}
							try {
								threads.push(await startThread(root, runtime, start));
							} catch (error) {
								console.warn(`slack: no thread for @${agent.handle}: ${String(error)}`);
								threads.push(await give(root, start, { handle: agent.handle, session: null }));
							}
						}
						return threads;
					});
					return { id, threads };
				},
			};
		},
		deleted: async (thing, ctx) => {
			const store = await ctx.get(SlackStore, {});
			const row = (await store.channels({}, ctx)).find((each) => each.log === thing);
			if (row !== undefined)
				await forget(ctx as Ctx<PiRoamPrincipal>, started!, dataDir()!, { channel: row.channel });
			await store.clear({ log: thing }, ctx);
		},
	});

	thingServer(host, RosterKind, {
		implement: ({ workspace, self }) => {
			const store = self.get(SlackStore, {});
			const channel = workspace as WorkspaceId;
			const runtime = self.registry(ServerRuntime);
			const change = async (context: unknown, to: (roster: Roster, known: Set<string>) => Roster) => {
				const ctx = context as Ctx<PiRoamPrincipal>;
				const row = (await store.channelOf({ channel }, ctx)) ?? emptyRow(channel);
				const known = new Set<string>((await store.allAgents({}, ctx)).map((agent) => agent.id));
				await store.setChannel({ ...row, roster: to(row.roster, known) }, ctx);
				await asServer(runtime, ctx, async (root) => {
					// Bindings first: they are quick, and what is taken away should go at once.
					const link = await envLink(root, runtime);
					for (const each of link === null ? [] : await (await root.get(SlackStore, {})).allOpened({}, root))
						if (each.channel === channel) await bindEnvironment(root, runtime, each, link);
					await resync(root, channel);
				});
				return null;
			};
			return {
				roster: () =>
					self.derive(
						[self.liveQuery(store.channel.one, { channel }, { first: 1 })],
						([{ rows }]) => rows[0]?.roster ?? EMPTY,
					),
				add: ({ members }, ctx) =>
					change(ctx, (roster, known) => {
						if (members.some((id) => !known.has(id))) throw invalid("args", "slack: no such agent");
						const all = [...new Set([...roster.members, ...members])];
						return { members: all, admin: roster.admin ?? all[0] ?? null };
					}),
				remove: ({ member }, ctx) =>
					change(ctx, (roster) => {
						const members = roster.members.filter((id) => id !== member);
						return { members, admin: roster.admin === member ? (members[0] ?? null) : roster.admin };
					}),
				setAdmin: ({ member }, ctx) =>
					change(ctx, (roster) => {
						if (!roster.members.includes(member)) throw invalid("args", "slack: the admin must be a member");
						return { ...roster, admin: member };
					}),
			};
		},
	});

	thingServer(host, ThreadKind, {
		implement: ({ workspace, self }) => {
			const runtime = self.registry(ServerRuntime);
			/** The files the calling agent may read, by its own session's record and nothing it says. */
			const readable = async (context: unknown) => {
				const ctx = context as Ctx<PiRoamPrincipal>;
				const principal = ctx.principal;
				if (principal?.kind !== "worker" || !(workspace as string).endsWith(principal.session))
					throw forbidden("slack: only the thread's own agent reads its files");
				return asServer(runtime, ctx, async (root) => {
					const rows = await root.get(SlackStore, {});
					const opened = await rows.opened({ session: principal.session }, root);
					if (opened === null || opened.channel === "" || opened.origin === "") return [];
					const channel = await rows.channelOf({ channel: opened.channel }, root);
					if (!channel?.roster.members.some((id) => id === opened.member))
						throw forbidden("slack: no longer a member of the channel");
					return (await rows.filesOf({ scope: opened.channel }, root)).filter(
						(file) => file.message >= opened.origin,
					);
				});
			};
			return {
				attached: async (_args, context) => ({
					files: (await readable(context)).map(({ id, name, size, mime }) => ({ id, name, size, mime })),
				}),
				readAttached: async ({ id, offset, line, lines }, context) => {
					const file = (await readable(context)).find((each) => each.id === id);
					if (file === undefined) throw invalid("args", "slack: no such file in this thread's channel");
					const path = join(folderIn(runtime.value!.dataDir), file.id);
					const { name, mime, size } = file;
					const image = mime.startsWith("image/");
					if (image && size > IMAGE_MAX) throw invalid("args", "slack: the image is too large to read");
					const start = image || line !== undefined ? 0 : (offset ?? 0);
					const handle = await openFile(path, "r");
					try {
						const want = image || line !== undefined ? size : Math.min(READ_MAX, Math.max(0, size - start));
						const { buffer, bytesRead } = await handle.read(Buffer.alloc(want), 0, want, start);
						let bytes = buffer.subarray(0, bytesRead);
						if (image) return { name, mime, data: bytes.toString("base64"), next: null };
						if (bytes.subarray(0, 8000).includes(0)) throw invalid("args", "slack: not a text file or a picture");
						if (line !== undefined) {
							const all = bytes.toString("utf8").split("\n");
							const part = all.slice(line - 1, line - 1 + (lines ?? 200)).join("\n");
							// Cut at the cap; `next` is then the byte to go on from.
							bytes = Buffer.from(part, "utf8");
							const before = line === 1 ? 0 : Buffer.byteLength(`${all.slice(0, line - 1).join("\n")}\n`);
							const cut = bytes.length > READ_MAX;
							return {
								name,
								mime,
								data: bytes.subarray(0, READ_MAX).toString("utf8"),
								next: cut ? before + READ_MAX : null,
							};
						}
						const end = start + bytes.length;
						return { name, mime, data: bytes.toString("utf8"), next: end < size ? end : null };
					} finally {
						await handle.close();
					}
				},
				finished: async (_args, context) => {
					await asServer(runtime, context as Ctx<PiRoamPrincipal>, (root) => publish(root, sessionOf(workspace)));
					return null;
				},
			};
		},
	});

	thingServer(host, OrchestratorKind, {
		implement: ({ workspace, self }) => {
			const runtime = self.registry(ServerRuntime);
			// One delegation at a time: the count and the thread it counts are one step.
			let last: Promise<unknown> = Promise.resolve();
			return {
				delegate: ({ member, task, request }, context) => {
					const ctx = context as Ctx<PiRoamPrincipal>;
					const principal = ctx.principal;
					const run = () =>
						asServer(runtime, ctx, async (root) => {
							const store = await root.get(SlackStore, {});
							if (principal?.kind !== "worker" || !(workspace as string).endsWith(principal.session))
								throw forbidden("slack: only the thread's own agent delegates");
							const own = await store.opened({ session: principal.session }, root);
							const row = own === null ? null : await store.channelOf({ channel: own.channel }, root);
							if (own === null || !own.admin || row === null || row.roster.admin !== own.member)
								throw forbidden("slack: only the channel's admin delegates");
							const handle = member.replace(/^@/, "");
							const sent = sentOf(request, [handle, task]).request;
							const key = { scope: "delegate", person: own.session, request: request ?? "" };
							const done = sent === undefined ? null : await store.request(key, root);
							if (done !== null) {
								if (done.digest !== sent!.digest) throw refused("conflict");
								return { thread: done.id as never };
							}
							const agent = (await store.allAgents({}, root)).find((each) => each.handle === handle);
							if (agent === undefined || agent.id === own.member || !row.roster.members.includes(agent.id))
								throw invalid("args", `slack: @${handle} is not another member of this channel`);
							const made = (await store.allOpened({}, root)).filter(
								(each) => each.delegated && each.origin === own.origin,
							).length;
							if (made >= DELEGATIONS_MAX) {
								await notify(root, own, { key: `cap:${own.origin}`, kind: "cap" });
								throw invalid("args", `slack: at most ${DELEGATIONS_MAX} delegations per message`);
							}
							const start = {
								key: `${own.origin}:${own.session}:${request ?? made}`,
								log: row.log,
								message: own.origin,
								channel: own.channel,
								member: agent.id,
								handle,
								person: own.person,
								by: own.handle,
								task,
								told: task,
								parent: own.session,
								environment: "",
								environmentChannel: "",
								at: Date.now(),
							};
							await store.putStart(start, root);
							const thread = await startThread(root, runtime, start);
							if (sent !== undefined)
								await store.putRequest({ ...key, sent: { id: thread.session!, digest: sent.digest } }, root);
							return { thread: thread.session as never };
						});
					const next = last.then(run, run);
					last = next.catch(() => {});
					return next;
				},
			};
		},
	});

	thingServer(host, MemberKind, {
		making: async ({ thing, input: { face = 0, ...input } }, ctx) => {
			const value: Member = { role: "", instructions: "", skills: [], files: [], ...input };
			const store = await ctx.get(SlackStore, {});
			if (value.handle === ADMIN_ALIAS) throw taken(value.handle);
			if ((await store.allAgents({}, ctx)).some((each) => each.handle === value.handle && each.id !== thing))
				throw taken(value.handle);
			await store.setMember({ member: thing, value }, ctx);
			if (isFace(face)) await store.putTone({ member: thing, tone: face }, ctx);
		},
		implement: ({ thing, self }) => {
			const store = self.get(SlackStore, {});
			const field = <K extends keyof Member>(key: K) =>
				self.derive(
					[self.liveQuery(store.member.one, { member: thing }, { first: 1 })],
					([{ rows }]) => rows[0]![key],
				);
			return {
				handle: () => field("handle"),
				role: () => field("role"),
				instructions: () => field("instructions"),
				skills: () => field("skills"),
				files: () => field("files"),
				set: async (value, ctx) => {
					if (value.handle === ADMIN_ALIAS) throw taken(value.handle);
					if ((await store.allAgents({}, ctx)).some((each) => each.handle === value.handle && each.id !== thing))
						throw taken(value.handle);
					return store.setMember({ member: thing, value }, ctx);
				},
				setFace: async ({ face }, ctx) => {
					if (isFace(face)) return store.putTone({ member: thing, tone: face }, ctx);
					// Automatic: the colour its neighbours have least, as for a new agent.
					const tones = new Map((await store.allTones({}, ctx)).map((each) => [each.member, each.tone]));
					tones.delete(thing);
					const rosters = (await store.channels({}, ctx)).map((row) => row.roster.members);
					return store.putTone({ member: thing, tone: colourFor(thing, rosters, tones) }, ctx);
				},
			};
		},
		deleted: async (thing, ctx) => {
			const store = await ctx.get(SlackStore, {});
			await store.clearMember({ member: thing }, ctx);
			await store.forget({ sessions: [], channel: "", member: thing }, ctx);
			for (const row of await store.channels({}, ctx)) {
				if (!row.roster.members.includes(thing)) continue;
				const members = row.roster.members.filter((id) => id !== thing);
				const admin = row.roster.admin === thing ? (members[0] ?? null) : row.roster.admin;
				await store.setChannel({ ...row, roster: { members, admin } }, ctx);
			}
		},
	});

	thingServer(host, OfficeKind, {
		implement: ({ self }) => {
			const store = self.get(SlackStore, {});
			const runtime = self.registry(ServerRuntime);
			const person = (context: unknown) => {
				const principal = (context as Ctx<PiRoamPrincipal>).principal;
				if (principal?.kind !== "person") throw forbidden("slack: for people");
				return principal;
			};
			const dataDir = () => runtime.value!.dataDir;
			return {
				footprint: (what, context) => footprint(context as Ctx<PiRoamPrincipal>, what),
				export: ({ name, ...what }, context) => exportData(context as Ctx<PiRoamPrincipal>, dataDir(), what, name),
				remove: async (what, context) => {
					const ctx = context as Ctx<PiRoamPrincipal>;
					await remove(ctx, runtime, await piId(ctx as never), dataDir(), what);
					return null;
				},
				agents: () => self.derive([self.liveQuery(store.agents.all, {}, { first: EVERY })], ([page]) => page.rows),
				grants: () => self.derive([self.liveQuery(store.grants.all, {}, { first: EVERY })], ([page]) => page.rows),
				pins: () =>
					self.derive([self.liveQuery(store.pins.all, {}, { first: EVERY })], ([page]) =>
						page.rows.map(({ key, environment }) => ({ key, environment })),
					),
				environments: async (_args, context) => {
					person(context);
					return asServer(runtime, context as Ctx<PiRoamPrincipal>, async (root) => {
						const link = await envLink(root, runtime);
						return { installed: link !== null, list: link === null ? [] : await link.list({}, root) };
					});
				},
				setEnvironment: async ({ session, environment, channel }, context) => {
					const who = person(context).person;
					await asServer(runtime, context as Ctx<PiRoamPrincipal>, async (root) => {
						const rows = await root.get(SlackStore, {});
						const opened = await rows.opened({ session }, root);
						// A direct message is its person's alone.
						if (opened === null || (opened.channel === "" && opened.person !== who))
							throw invalid("args", "slack: no such thread");
						const row = (await rows.channelOf({ channel: opened.channel }, root)) ?? undefined;
						if (environment !== "" && (await envMode(root, environment, whoOf(opened, row))) === null)
							throw invalid("args", `slack: @${opened.handle} may not use that environment`);
						await rows.setPin({ key: session, environment, channel }, root);
						await bindEnvironment(root, runtime, opened);
					});
					return null;
				},
				setGrant: async ({ thing, rules }, context) => {
					person(context);
					const ctx = context as Ctx<PiRoamPrincipal>;
					await store.setGrant({ thing, rules }, ctx);
					await asServer(runtime, ctx, async (root) => {
						// An environment's grant is part of its sessions' bindings: quick, so before the slower resync.
						const link = await envLink(root, runtime);
						for (const each of link === null ? [] : await (await root.get(SlackStore, {})).allOpened({}, root))
							await bindEnvironment(root, runtime, each, link);
						await resync(root);
					});
					return null;
				},
				openDm: async ({ member }, context) => {
					const who = person(context).person;
					return asServer(runtime, context as Ctx<PiRoamPrincipal>, async (root) => {
						const rows = await root.get(SlackStore, {});
						const have = (await rows.allOpened({}, root)).find(
							(each) => each.channel === "" && each.member === member && each.person === who,
						);
						if (have !== undefined) return { session: have.session as never };
						const agent = await rows.agent({ member }, root);
						if (agent === null) throw invalid("args", "slack: no such agent");
						const open = { channel: null, agent, person: who, origin: "", delegated: false };
						return { session: (await openSession(root, open)).session as never };
					});
				},
				dms: async (_args, context) => {
					const who = person(context).person;
					return (await store.allOpened({}, context as Ctx<PiRoamPrincipal>))
						.filter((each) => each.channel === "" && each.person === who)
						.map((each) => ({ member: each.member as never, session: each.session as never }));
				},
				notes: ({ before }, context) =>
					store.notes({ person: person(context).person, before: before ?? "~" }, context as Ctx<PiRoamPrincipal>),
				addNote: async ({ text, files = [], request }, context) => {
					const who = person(context).person;
					const args = {
						person: who,
						text: checked(text, files.length > 0),
						scope: notesScope(who),
						files,
						...sentOf(request, [text, files]),
					};
					const { outcome, note } = await store.addNote(args, context as Ctx<PiRoamPrincipal>);
					if (outcome === "conflict" || outcome === "unready") throw refused(outcome);
					if (note === null) throw invalid("args", "slack: that note was deleted");
					return note;
				},
				editNote: async ({ id, text }, context) => {
					const who = person(context).person;
					const args = { person: who, id, text: checked(text) };
					if (!(await store.editNote(args, context as Ctx<PiRoamPrincipal>)))
						throw invalid("args", "slack: no such note of yours");
					return null;
				},
				deleteNote: async ({ id }, context) => {
					const who = person(context).person;
					if (!(await store.deleteNote({ person: who, id }, context as Ctx<PiRoamPrincipal>)))
						throw invalid("args", "slack: no such note of yours");
					const ctx = context as Ctx<PiRoamPrincipal>;
					const held = (await store.filesOf({ scope: notesScope(who) }, ctx)).filter(
						(each) => each.message === id,
					);
					await removeFiles(store, runtime.value!.dataDir, held, ctx);
					return null;
				},
				search: async ({ query, zone, channels, before }, context) => {
					const { person: who, name: myName } = person(context);
					const ctx = context as Ctx<PiRoamPrincipal>;
					const { terms, error } = parseQuery(query, dayOf(Date.now(), zone));
					if (error !== null) throw invalid("args", `slack: the search has a mistake at ${error.token}`);
					if (terms.length === 0) return { results: [], next: null };
					const names = new Map(channels.map((channel) => [channel.id, channel.name]));
					// A channel message's environment, by name; read only when the search asks.
					const pinned = new Map<string, string>();
					if (terms.some((term) => term.key === "env"))
						await asServer(runtime, ctx, async (root) => {
							const link = await envLink(root, runtime);
							if (link === null) return;
							const named = new Map((await link.list({}, root)).map((each) => [each.id, each.name]));
							for (const pin of await (await root.get(SlackStore, {})).allPins({}, root)) {
								const name = named.get(pin.environment);
								if (name !== undefined) pinned.set(pin.key, name);
							}
						});
					const found: { channel: string; name: string; message: Parameters<typeof keep>[2] }[] = [];
					// Where a scan stopped short: nothing older than it is answered yet.
					let floor = "";
					const keep = (
						channel: string,
						name: string,
						message: Awaited<ReturnType<typeof store.older>>["messages"][number],
						more: { readonly file: boolean; readonly with?: string },
					) => {
						const item = {
							text: message.text,
							channel: name,
							self: channel === "",
							author: message.author,
							threads: message.threads.map((thread) => thread.handle),
							day: dayOf(message.at, zone),
							env: pinned.get(message.id),
							...more,
						};
						if (!matches(terms, item, who)) return 0;
						found.push({ channel, name, message });
						return 1;
					};
					const scan = async (
						read: (cursor: string) => Promise<{ ids: string[]; hits: number; more: boolean }>,
					) => {
						let cursor = before ?? "~";
						for (let scanned = 0, hits = 0; ; ) {
							const page = await read(cursor);
							scanned += page.ids.length;
							hits += page.hits;
							cursor = page.ids.at(-1) ?? cursor;
							if (!page.more) return;
							if (hits >= PAGE || scanned >= SCANNED) {
								if (cursor > floor) floor = cursor;
								return;
							}
						}
					};
					for (const row of await store.channels({}, ctx)) {
						const name = names.get(row.channel);
						if (name === undefined || row.log === "" || !(await holds(ctx, row, "read"))) continue;
						const holding = await filed(store, row.channel, ctx);
						await scan(async (cursor) => {
							const page = await store.older({ log: row.log as never, before: cursor }, ctx);
							let hits = 0;
							for (const message of page.messages)
								hits += keep(row.channel, name, message, { file: holding.has(message.id) });
							return { ids: page.messages.map((message) => message.id), hits, more: page.more };
						});
					}
					// The caller's own notes: read by their own key.
					const noted = await filed(store, notesScope(who), ctx);
					await scan(async (cursor) => {
						const page = await store.notes({ person: who, before: cursor }, ctx);
						const author = { kind: "person" as const, person: who, name: myName };
						let hits = 0;
						for (const { id, at, text } of page.notes)
							hits += keep("", "", { id, at, author, text, threads: [] }, { file: noted.has(id) });
						return { ids: page.notes.map((note) => note.id), hits, more: page.more };
					});
					// The caller's own direct messages, read as them: nobody else's, and nothing kept of them.
					for (const dm of await store.allOpened({}, ctx)) {
						if (dm.channel !== "" || dm.person !== who) continue;
						let read: Awaited<ReturnType<typeof reader>>;
						try {
							read = await reader(ctx, dm.session);
						} catch {
							continue; // Removed, or no longer theirs.
						}
						await scan(async (cursor) => {
							const page = await read();
							const said = page.said.filter((each) => each.id < cursor);
							let hits = 0;
							for (const { id, at, by, text, file } of said) {
								const author =
									by === undefined
										? { kind: "agent" as const, session: dm.session as never, name: dm.handle }
										: { kind: "person" as const, person: by.person as never, name: by.name };
								const message = { id, at: at as never, author, text: text.slice(0, TEXT_MAX), threads: [] };
								hits += keep(`dm:${dm.member}`, dm.handle, message, { file, with: dm.handle });
							}
							return { ids: said.map((each) => each.id), hits, more: page.more };
						});
					}
					const ordered = found
						.filter((each) => each.message.id >= floor)
						.sort((a, b) => (a.message.id < b.message.id ? 1 : -1));
					const results = ordered.slice(0, PAGE);
					const next = ordered.length > PAGE ? results.at(-1)!.message.id : floor === "" ? null : floor;
					return { results, next };
				},
			};
		},
	});
});

/** The messages or notes of `scope` that hold a file. */
async function filed(
	store: { filesOf: (args: { scope: string }, ctx: Ctx<PiRoamPrincipal>) => Promise<readonly { message: string }[]> },
	scope: string,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Set<string>> {
	return new Set((await store.filesOf({ scope }, ctx)).map((file) => file.message));
}
