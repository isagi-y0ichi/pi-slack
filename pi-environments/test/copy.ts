// A copy of the plugin without its node_modules: a test server refuses base plugins' modules (`/v1/prompt`,
// `/v1/sessions`) when the base lies inside the plugin's own folder.
import { cp, mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

export async function pluginCopy(from = ""): Promise<string> {
	const to = await mkdtemp(join(tmpdir(), "pi-env-"));
	for (const name of await readdir(join(ROOT, from)))
		if (!["node_modules", "test", ".git", "demo"].includes(name))
			await cp(join(ROOT, from, name), join(to, name), { recursive: true });
	return to;
}
