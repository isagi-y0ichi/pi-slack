// The server's half of v0.4's services: the gate every risky call passes, what a session's readers see of its run and
// approvals, and each person's inbox. Items are kept a person each and change in place.
import {
	allow,
	type Ctx,
	constant,
	deny,
	epochNow,
	type FacetHost,
	forbidden,
	type PiRoamPrincipal,
	uuidv7,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { callerKey, ServerRuntime, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { colourFor } from "./avatar.ts";
import { EVERY, openAndNewest } from "./bounded.ts";
import { type Approval, type Item, SlackDesk, SlackFeed, SlackGate } from "./contract-live.ts";
import { gatedKind } from "./gated.ts";
import { askKey, defaultRules, ENVIRONMENT, granted, modeOf } from "./grants.ts";
import { reachOf } from "./reach.ts";
import { asServer, marked, piId, summarize, toolRows, whoOf } from "./sessions.ts";
import { step } from "./step.ts";
import { type Opened, SlackStore } from "./store.ts";

type Root = Ctx<PiRoamPrincipal>;

/** The closed approvals of a session and the closed items of an inbox a page is sent; open ones are all sent. */
const APPROVALS_KEPT = 200;
const ITEMS_KEPT = 500;
const needsYou = (item: Item) => item.kind !== "finished" && item.outcome === "";

export type News = Pick<Item, "key" | "kind"> & Partial<Pick<Item, "request" | "tool" | "outcome">>;

/** Tells those who took part in the thread of `opened`; an item with the same key changes, and is new again. */
export async function notify(root: Root, opened: Opened, news: News): Promise<void> {
	const store = await root.get(SlackStore, {});
	const persons = new Set<string>([opened.person]);
	try {
		await summarize(root, opened.session, opened.handle, persons);
	} catch (error) {
		console.warn(`slack: who took part in a thread not read: ${String(error)}`);
	}
	for (const person of persons) {
		const before = await store.item({ person, key: news.key }, root);
		const item: Item = {
			id: before?.id ?? uuidv7(),
			at: epochNow(),
			agent: opened.handle,
			channel: opened.channel,
			session: opened.session,
			origin: opened.origin,
			request: "",
			tool: "",
			outcome: "",
			resolved: 0,
			read: false,
			...news,
		};
		await store.putItem({ person, item }, root);
	}
}

/** Settles the open items of `session` that `pick` names: they change where they are. */
export async function resolve(
	root: Root,
	opened: Opened,
	pick: (item: Item) => boolean,
	outcome: Item["outcome"],
): Promise<void> {
	const store = await root.get(SlackStore, {});
	const persons = new Set<string>([opened.person]);
	await summarize(root, opened.session, opened.handle, persons).catch(() => {});
	for (const person of persons)
		for (const item of await store.allItems({ person }, root))
			if (item.session === opened.session && item.outcome === "" && pick(item))
				await store.putItem({ person, item: { ...item, outcome, resolved: epochNow() } }, root);
}

const openedOf = async (root: Root, session: string) =>
	(await (await root.get(SlackStore, {})).opened({ session }, root)) ?? undefined;

const UNGRANTED = "You have not been given this tool here. A person grants tools on the Tools page.";
const NEVER = "Agents here can't change tools, roles or places. Ask a person to.";

type Verdict = { readonly ask: boolean; readonly agent: string; readonly block: string };

/**
 * Whether this call may run, and whether a person decides it first: by the grants of now, whatever the session shows.
 * Calls of sessions the plugin did not open pass.
 */
async function check(root: Root, session: string, tool: string): Promise<Verdict> {
	const opened = await openedOf(root, session);
	if (opened === undefined) {
		// No record is not enough to let a call through: a session we marked and can't find is refused (the throw).
		if (await marked(root, session as WorkspaceId)) throw new Error("slack: this session's record can't be read");
		return { ask: false, agent: "", block: "" };
	}
	const verdict = { ask: false, agent: opened.handle, block: "" };
	const reach = reachOf(tool);
	if (reach.kind === "open") return verdict;
	if (reach.kind === "never") return { ...verdict, block: NEVER };
	const store = await root.get(SlackStore, {});
	const grants = new Map((await store.allGrants({}, root)).map((grant) => [grant.thing, grant.rules]));
	const channel = (await store.channelOf({ channel: opened.channel }, root)) ?? undefined;
	const who = whoOf(opened, channel);
	const pi = await piId(root);
	// What comes down to the session: a thing made in it grants nothing.
	const rows = (await toolRows(root, session as WorkspaceId)).filter(
		(each) => reach.of.includes(each.kind) && !each.hidden,
	);
	const rulesFor = (row: (typeof rows)[number]) => grants.get(row.thing) ?? defaultRules(row.kind, row.from!, pi);
	// The nearest is the one in effect.
	const row = rows.at(-1);
	const has = (each: (typeof rows)[number]) => granted(rulesFor(each), who) !== null;
	if (row === undefined || !(reach.every ? rows.every(has) : has(row))) return { ...verdict, block: UNGRANTED };
	// Any environment being granted offers the tools; a call needs the thread's own, by the grants of now.
	if (reach.of.includes(ENVIRONMENT)) {
		const pin = await store.pin({ key: session }, root);
		const id = pin?.environment ?? "";
		if (modeOf(grants.get(id) ?? [], grants.get(askKey(id)) ?? [], who) === null)
			return { ...verdict, block: UNGRANTED };
	}
	if (gatedKind(tool) === undefined) return verdict;
	return { ...verdict, ask: modeOf(rulesFor(row), grants.get(askKey(row.thing)) ?? [], who) !== "allow" };
}

export function serveLive(host: FacetHost<PiRoamPrincipal>): void {
	const own = (session: string, principal: PiRoamPrincipal) =>
		principal.kind === "server" || (principal.kind === "worker" && principal.session === session);

	host.serve(
		SlackGate,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const run = <T>(context: unknown, fn: (root: Root, opened: Opened | undefined) => Promise<T>) =>
				asServer(runtime, context as Root, async (root) => fn(root, await openedOf(root, session)));
			const approvals = async (root: Root) => (await root.get(SlackStore, {})).allApprovals({ session }, root);
			const close = async (root: Root, opened: Opened, row: Approval, status: Approval["status"]) => {
				await (await root.get(SlackStore, {})).putApproval({ ...row, status, decided: epochNow() }, root);
				const outcome = status === "approved" || status === "denied" ? status : "stopped";
				await resolve(root, opened, (item) => item.request === row.request, outcome);
			};
			return {
				check: ({ tool, digest }, context) =>
					run(context, async (root, opened) => {
						const store = await root.get(SlackStore, {});
						const denied = opened !== undefined && (await store.isDenied({ session, digest }, root));
						return { ...(await check(root, session, tool)), denied };
					}),
				doing: ({ doing }, context) =>
					run(context, async (root, opened) => {
						if (opened !== undefined) await (await root.get(SlackStore, {})).setDoing({ session, doing }, root);
						return null;
					}),
				denied: ({ digest }, context) =>
					run(context, async (root, opened) => {
						if (opened !== undefined) await (await root.get(SlackStore, {})).setDenied({ session, digest }, root);
						return null;
					}),
				asked: ({ request, tool }, context) =>
					run(context, async (root, opened) => {
						if (opened === undefined) return null;
						const store = await root.get(SlackStore, {});
						if ((await approvals(root)).some((each) => each.request === request)) return null;
						step("asking");
						const row = { request, session, agent: opened.handle, tool, at: epochNow(), decided: 0 };
						await store.putApproval({ ...row, status: "open" }, root);
						await notify(root, opened, { key: `approval:${request}`, kind: "approval", request, tool });
						return null;
					}),
				settled: ({ request, status }, context) =>
					run(context, async (root, opened) => {
						const row = (await approvals(root)).find((each) => each.request === request);
						if (opened !== undefined && row?.status === "open") await close(root, opened, row, status);
						return null;
					}),
				question: (_args, context) =>
					run(context, async (root, opened) => {
						if (opened !== undefined) await notify(root, opened, { key: `asked:${session}`, kind: "asked" });
						return null;
					}),
				ended: ({ kind }, context) =>
					run(context, async (root, opened) => {
						if (opened === undefined) return null;
						const store = await root.get(SlackStore, {});
						// The run is over: nothing is being done, and a person's next words may lead to asking again.
						await store.setDoing({ session, doing: null }, root);
						await store.clearDenied({ session }, root);
						for (const each of await store.allRuns({ session }, root))
							await store.putRun({ ...each, ended: epochNow() }, root);
						if (kind === "answered") {
							await resolve(root, opened, (item) => item.kind === "failed" || item.kind === "asked", "resolved");
							return null;
						}
						for (const row of await approvals(root))
							if (row.status === "open") await close(root, opened, row, "closed");
						if (kind === "failed") await notify(root, opened, { key: `failed:${session}`, kind: "failed" });
						return null;
					}),
			};
		},
		{
			admit: ({ session }, principal) =>
				constant(own(session, principal) ? allow({ granted: [] }) : deny("slack: the session's own worker only")),
		},
	);

	host.serve(
		SlackFeed,
		({ session }, _principal, _admitted, self) => {
			const store = self.get(SlackStore, {});
			return {
				// One row a session.
				runs: self.derive([self.liveQuery(store.runs.of, { session }, { first: EVERY })], ([page]) => page.rows),
				approvals: self.derive(
					[self.liveQuery(store.approvals.of, { session }, { first: EVERY })],
					([page]) => openAndNewest(page.rows, (row) => row.status === "open", APPROVALS_KEPT).rows,
				),
				doing: self.derive(
					[self.liveQuery(store.doings.of, { session }, { first: 1 })],
					([page]) => page.rows[0] ?? null,
				),
				earlier: self.derive(
					[self.liveQuery(store.approvals.of, { session }, { first: EVERY })],
					([page]) => openAndNewest(page.rows, (row) => row.status === "open", APPROVALS_KEPT).more,
				),
			};
		},
		{
			// Whoever may read the session, and no one else.
			admit: ({ session }, principal, self) => {
				if (principal.kind !== "person") return constant(deny("slack: for people"));
				const { answer } = self.get(SessionAccess, { session, callerKey: callerKey(principal) });
				return self.derive([answer], ([given]) =>
					given === null ? deny("no access to this session") : allow({ granted: [] }),
				);
			},
		},
	);

	host.serve(
		SlackDesk,
		({ person }, _principal, _admitted, self) => {
			const store = self.get(SlackStore, {});
			const mine = (context: unknown) => {
				const principal = (context as Root).principal;
				if (principal?.kind !== "person" || principal.person !== person) throw forbidden("slack: not your inbox");
				return context as Root;
			};
			return {
				items: self.derive(
					[self.liveQuery(store.inbox.of, { person }, { first: EVERY })],
					([page]) => openAndNewest(page.rows, needsYou, ITEMS_KEPT).rows,
				),
				earlier: self.derive(
					[self.liveQuery(store.inbox.of, { person }, { first: EVERY })],
					([page]) => openAndNewest(page.rows, needsYou, ITEMS_KEPT).more,
				),
				tones: self.derive([self.liveQuery(store.tones.all, {}, { first: EVERY })], ([page]) => page.rows),
				readAll: async (_args, context) => {
					const ctx = mine(context);
					for (const item of await store.allItems({ person }, ctx))
						if (!item.read) await store.putItem({ person, item: { ...item, read: true } }, ctx);
					return null;
				},
				settle: async (_args, context) => {
					const ctx = mine(context);
					const agents = await store.allAgents({}, ctx);
					const rosters = (await store.channels({}, ctx)).map((row) => row.roster.members as readonly string[]);
					const tones = new Map((await store.allTones({}, ctx)).map((each) => [each.member, each.tone]));
					for (const { id } of [...agents].sort((a, b) => (a.id < b.id ? -1 : 1))) {
						if (tones.has(id)) continue;
						const tone = colourFor(id, rosters, tones);
						tones.set(id, tone);
						await store.putTone({ member: id, tone }, ctx);
					}
					return null;
				},
			};
		},
		{
			admit: ({ person }, principal) =>
				constant(
					principal.kind === "person" && principal.person === person
						? allow({ granted: [] })
						: deny("slack: an inbox is its person's alone"),
				),
		},
	);
}
