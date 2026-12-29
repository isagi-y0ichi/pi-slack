// The environments plugin beside Pi Slack in a test Pi: its copies, the fake service and an environment set up.
import { BACKGROUND_CONTEXT as context, until, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { within } from "@earendil-works/pi-roam/v1/testing";
import { EnvironmentKind } from "isagi-environments/contract";
import { fakeService } from "../../pi-environments/fake/service.ts";
import { pluginCopy as environmentsCopy } from "../../pi-environments/test/copy.ts";
import type { World } from "./world.ts";

export const environmentPlugins = async () => [await environmentsCopy(), await environmentsCopy("demo")];
export const fake = () => fakeService({ key: "long-lived-key-7f3a9c21" });

export async function environment(
	w: World,
	service: Awaited<ReturnType<typeof fake>>,
	name: string,
	over: { production?: boolean; read?: "allow" | "ask" | "off"; change?: "allow" | "ask" | "off" } = {},
): Promise<string> {
	await w.server(async (root) => {
		const vault = (await root.get(OneThing, { kind: FileVaultKind.name })).thing;
		await until(vault, (id) => id !== "", within("the file vault", root));
	});
	return w.as(w.owner, async (ctx) => {
		const place = withTicks(await ctx.get(Workspace, { workspace: w.pi }), "make")!;
		const made = await place.makeThing({ kind: EnvironmentKind.name as never, name, input: { name } as never }, ctx);
		const thing = made.thing as string;
		const ref = await ctx.get(EnvironmentKind.contract, { workspace: w.pi, thing: thing as never });
		const held = withTicks(ref, "edit")!;
		await held.set(
			{
				label: name,
				colour: over.production ? "red" : "green",
				production: over.production ?? false,
				enabled: true,
				baseUrl: service.url,
				allowedHosts: [service.host],
				privateHosts: [],
				source: "http",
				settings: { url: `${service.url}/token`, headers: "x-api-key: {secret:key}" },
				header: "Authorization: Bearer {token}",
				read: over.read ?? "allow",
				change: over.change ?? "ask",
				timeoutMs: 5000,
				maxBytes: 100_000,
				healthPath: "/health",
			},
			ctx,
		);
		await held.setSecret({ name: "key", value: service.key }, ctx);
		await held.test({}, ctx);
		return thing;
	});
}

export { context };
