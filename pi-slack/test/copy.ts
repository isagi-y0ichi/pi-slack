// A copy of the plugin without its node_modules: a test server refuses base plugins' modules (`/v1/prompt`,
// `/v1/sessions`) when the base lies inside the plugin's own folder.
import { cp, mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

export async function pluginCopy(): Promise<string> {
	const to = await mkdtemp(join(tmpdir(), "pi-slack-"));
	for (const name of await readdir(ROOT))
		if (!["node_modules", "test", "bench", ".git"].includes(name))
			await cp(join(ROOT, name), join(to, name), { recursive: true });
	// The one package it bundles.
	const dependency = join("node_modules", "isagi-environments");
	await cp(join(ROOT, dependency), join(to, dependency), { recursive: true });
	return to;
}
