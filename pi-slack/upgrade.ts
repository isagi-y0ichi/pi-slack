// After a start, and behind it: what a stop cut short is finished (starting.ts), and once per release every session
// already open is brought up to the tool defaults of now, a page at a time. Until then, and if it fails, nothing more is allowed: the gate decides every call by the
// grants of now. This only stops an agent being offered tools it would be refused.

import { type Ctx, contribute, type FacetHost, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { bindEnvironment, envLink } from "./env-server.ts";
import { laterThanThis, slackPlugin, VERSION } from "./plugin.ts";
import { asServer, type Runtime, resync } from "./sessions.ts";
import { resume } from "./starting.ts";
import { SlackStore } from "./store.ts";

/** How often, and after how long, a pass with a session left over is tried again: kinds may still be loading. */
const TRIES = 3;
const WAIT_MS = 2000;

export async function reachSessions(root: Ctx<PiRoamPrincipal>, wait = WAIT_MS): Promise<void> {
	const store = await root.get(SlackStore, {});
	const reached = await store.reached({}, root);
	// A later release's stamp stays: it is what makes this one refuse the data.
	if (reached === VERSION || laterThanThis(reached)) return;
	for (let tried = 1; ; tried++) {
		if ((await resync(root)) === 0 || tried === TRIES) break;
		await new Promise((resolve) => setTimeout(resolve, wait));
	}
	// A session that still failed is one that is gone or broken; the gate holds for it.
	await store.setReached({ version: VERSION }, root);
}

/** A stop between a grant's change and its sessions' bindings leaves those behind: each start brings them up. */
async function rebind(root: Ctx<PiRoamPrincipal>, runtime: Runtime): Promise<void> {
	const link = await envLink(root, runtime);
	if (link === null) return;
	for (const each of await (await root.get(SlackStore, {})).allOpened({}, root))
		await bindEnvironment(root, runtime, each, link).catch((error) =>
			console.warn(`slack: a session's environment was not bound: ${String(error)}`),
		);
}

export function serveUpgrade(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, slackPlugin.id("upgrade"), (self) => {
		const runtime = self.registry(ServerRuntime);
		let begun = false;
		const since = Date.now();
		// Its handler runs beside the start, not in it.
		self.on(runtime, async (_value, context) => {
			if (begun) return;
			begun = true;
			try {
				await asServer(runtime, context as Ctx<PiRoamPrincipal>, async (root) => {
					// First: words a stop cut short wait for nothing. A binding left behind allows nothing meanwhile.
					await resume(root, runtime, since);
					await rebind(root, runtime);
					// Last: its stamp says the whole pass is done.
					await reachSessions(root);
				});
			} catch (error) {
				console.warn(`slack: the start's work is not done, at ${VERSION}: ${String(error)}`);
			}
		});
	});
}
