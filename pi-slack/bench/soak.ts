// A working day sped up: 480 posts, 60 of them starting a thread, and 300 moves between pages, in one server and one
// page left open. Prints what each holds after every tenth; a line that keeps climbing is a leak.
//   node --expose-gc ... bench/soak.ts
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { openPage, owner, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { pluginCopy } from "../test/copy.ts";
import { world } from "../test/world.ts";

const page = await openPage(
	{
		plugins: [await pluginCopy(), TEST_MODEL_PROVIDER],
		as: (server, ctx) => owner(server, ctx),
		viewport: { width: 1440, height: 900, phone: false },
		ownServer: "soak",
	},
	context,
);
const w = await world(["Test answer from the scripted model."], page.server);
const channel = await w.channel("test-data");
await w.roster(w.owner, channel, "add", { members: [await w.agent("atlas")] });
const b = page.browser;
await page.open("/");
const app = `[...document.querySelectorAll("a, button")].find((e) => e.textContent.trim() === "Pi Slack")`;
await b.wait(`${app} !== undefined || document.querySelector("[data-slack]")`);
await b.evaluate(`${app}?.click()`);
await b.wait(`document.querySelector("[data-slack]")`);
await b.call("Performance.enable", {});

const NAVS = ["#inbox", "Agents", "Tools", "Help", "#test-data"];
const mb = (bytes: number) => Math.round(bytes / 1e5) / 10;
let threads = 0;
console.log("round posts threads server-MB page-MB dom-nodes listeners");
for (let round = 1; round <= Number(process.env.SOAK_ROUNDS ?? 10); round++) {
	for (let i = 0; i < 48; i++) {
		const tagged = i % Number(process.env.SOAK_EVERY ?? 8) === 0 && process.env.SOAK_THREADS !== "0";
		await w.post(w.owner, channel, `${tagged ? "@atlas " : ""}Test data: line ${round}.${i}`);
		if (tagged) {
			threads++;
			await w.eventually(async () => (await w.opened()).length >= threads);
		}
		if ((i % 2 === 0 || i % 3 === 0) && process.env.SOAK_MOVES !== "0") {
			const nav = NAVS[i % NAVS.length]!;
			await b.evaluate(`document.querySelector('[data-slack-nav="${nav}"]')?.click()`);
		}
	}
	await b.evaluate(`document.querySelector('[data-slack-nav="#test-data"]').click()`);
	await new Promise((resolve) => setTimeout(resolve, 3000));
	await b.call("HeapProfiler.collectGarbage", {});
	const { metrics } = (await b.call("Performance.getMetrics", {})) as {
		metrics: { name: string; value: number }[];
	};
	const of = (name: string) => metrics.find((each) => each.name === name)!.value;
	(globalThis as { gc?: () => void }).gc?.();
	console.log(
		round,
		round * 48,
		threads,
		mb(process.memoryUsage().heapUsed),
		mb(of("JSHeapUsedSize")),
		of("Nodes"),
		of("JSEventListeners"),
	);
}
await page.close(context);
process.exit(0);
