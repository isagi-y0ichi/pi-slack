// Environments, when the plugin that holds them is installed: Pi Slack picks one per thread and says who may use it.
// It never sees a token or a secret; `Link` carries names and states only.
import { type Ctx, epochNow, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { ENVIRONMENT_KIND, Link, type Mode, type Observer } from "isagi-environments/link";
import { askKey, modeOf, type Who } from "./grants.ts";
import { notify, resolve } from "./live-server.ts";
import { asServer, type Runtime, whoOf } from "./sessions.ts";
import { type Opened, SlackStore } from "./store.ts";

type Root = Ctx<PiRoamPrincipal>;

export { ENVIRONMENT_KIND };

/** How long the plugin may take to answer, in ms: one that is on but failed to load never does. */
const LINK_MS = 3000;

/**
 * The plugin's server contract; `null`: it is not installed, switched off or does not answer, and waiting for it would
 * hold up what has nothing to do with it. Nothing is allowed by that: its own server judges every call.
 */
export async function envLink(root: Root, runtime: Runtime, wait = LINK_MS) {
	const value = runtime.value as ServerRuntime;
	const row = value.plugins.rows().byName("isagi.environments" as never);
	if (row === undefined || row.switch === null) return null;
	if (row.switch.kind !== "required" && !row.switch.on) return null;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<null>((resolve) => {
		timer = setTimeout(() => {
			console.warn("slack: the environments plugin does not answer; going on without it");
			resolve(null);
		}, wait);
	});
	const link = Promise.resolve(root.get(Link, {}));
	link.catch(() => {});
	try {
		return await Promise.race([link, late]);
	} finally {
		clearTimeout(timer);
	}
}

export type EnvLink = Awaited<ReturnType<typeof envLink>>;

/** How `who` may use environment `id` under Pi Slack's grants; `null`: not at all. Nobody is granted until set. */
export async function envMode(root: Root, id: string, who: Who): Promise<Mode | null> {
	const store = await root.get(SlackStore, {});
	const grants = new Map((await store.allGrants({}, root)).map((grant) => [grant.thing, grant.rules]));
	return modeOf(grants.get(id) ?? [], grants.get(askKey(id)) ?? [], who);
}

/** Gives the session of `opened` what its pin names, as far as its agent is granted it now. */
export async function bindEnvironment(
	root: Root,
	runtime: Runtime,
	opened: Opened,
	/** Asked for once by a caller with many. */
	known?: EnvLink,
): Promise<void> {
	const link = known === undefined ? await envLink(root, runtime) : known;
	if (link === null) return;
	const store = await root.get(SlackStore, {});
	const pin = await store.pin({ key: opened.session }, root);
	const session = opened.session;
	if (pin === null) {
		await link.bind({ session, environment: null, channel: "", agent: opened.handle, mode: "off" }, root);
		return;
	}
	const channel = (await store.channelOf({ channel: opened.channel }, root)) ?? undefined;
	const mode = await envMode(root, pin.environment, whoOf(opened, channel));
	await link.bind(
		{ session, environment: pin.environment, channel: pin.channel, agent: opened.handle, mode: mode ?? "off" },
		root,
	);
}

/** An environment's approvals show where Pi Slack's own do: in the thread and in the inbox. */
export function observer(runtime: Runtime): Observer {
	const inSession = async (root: unknown, session: string, fn: (root: Root, opened: Opened) => Promise<void>) => {
		await asServer(runtime, root as Root, async (ctx) => {
			const opened = await (await ctx.get(SlackStore, {})).opened({ session }, ctx);
			if (opened !== null) await fn(ctx, opened);
		});
	};
	return {
		grant: async (root, { session, environment }) => {
			let mode: Mode | undefined;
			await inSession(root, session, async (ctx, opened) => {
				const store = await ctx.get(SlackStore, {});
				const pin = await store.pin({ key: session }, ctx);
				const channel = (await store.channelOf({ channel: opened.channel }, ctx)) ?? undefined;
				const now =
					pin?.environment === environment ? await envMode(ctx, environment, whoOf(opened, channel)) : null;
				mode = now ?? "off";
			});
			return mode;
		},
		asked: (root, { session, request, tool }) =>
			inSession(root, session, async (ctx, opened) => {
				const store = await ctx.get(SlackStore, {});
				// Told again after a stop: the card stands as it is.
				if ((await store.allApprovals({ session }, ctx)).some((each) => each.request === request)) return;
				const row = { request, session, agent: opened.handle, tool, at: epochNow(), decided: 0 };
				await store.putApproval({ ...row, status: "open" }, ctx);
				await notify(ctx, opened, { key: `approval:${request}`, kind: "approval", request, tool });
			}),
		settled: (root, { session, request, status }) =>
			inSession(root, session, async (ctx, opened) => {
				const store = await ctx.get(SlackStore, {});
				const row = (await store.allApprovals({ session }, ctx)).find((each) => each.request === request);
				if (row?.status !== "open") return;
				await store.putApproval({ ...row, status, decided: epochNow() }, ctx);
				const outcome = status === "closed" ? "stopped" : status;
				await resolve(ctx, opened, (item) => item.request === request, outcome);
			}),
	};
}
