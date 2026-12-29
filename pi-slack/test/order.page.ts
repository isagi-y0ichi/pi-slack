// Waiting calls keep their places: a new one comes below those already there, in the inbox too.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, Workspace, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import { callAnswer, type OpenedPage, openPage, owner, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { askKey } from "../grants.ts";
import { pluginCopy } from "./copy.ts";
import { type World, world } from "./world.ts";

let page: OpenedPage;
let w: World;
let channel: WorkspaceId;

before(async () => {
	page = await openPage(
		{
			plugins: [await pluginCopy(), TEST_MODEL_PROVIDER],
			as: (server, ctx) => owner(server, ctx),
			viewport: { width: 1440, height: 1100, phone: false },
			colorScheme: "dark",
			ownServer: "seeds its own workspace",
		},
		context,
	);
	w = await world([callAnswer("bash", { command: "echo 'test data'" })], page.server);
	channel = await w.channel("test-data");
	const members = [await w.agent("atlas"), await w.agent("reviewer"), await w.agent("log-hunter")];
	await w.roster(w.owner, channel, "add", { members });
	const made = await w.as(w.owner, async (ctx) => {
		const place = withTicks(await ctx.get(Workspace, { workspace: channel }), "make")!;
		const input = { disabled: [] } as never;
		return place.makeThing({ kind: "pi.tools.coding" as never, name: "Coding", input }, ctx);
	});
	const rules = [{ level: "channel", channel }];
	await w.office(w.owner, "manage", "setGrant", { thing: made.thing as string, rules });
	await w.office(w.owner, "manage", "setGrant", { thing: askKey(made.thing as string), rules });
});
after(() => page.close(context));

const asked = () =>
	page.browser.evaluate<string[]>(
		`[...document.querySelectorAll('[data-slack-item="approval"]')].map((e) => e.textContent.match(/@([a-z-]+) wants/)?.[1])`,
	);

describe("waiting calls", () => {
	it("keep the order they came in, a new one last", async () => {
		await page.open("/");
		const app = `[...document.querySelectorAll("a, button")].find((e) => e.textContent.trim() === "Pi Slack")`;
		await page.browser.wait(`${app} !== undefined || document.querySelector("[data-slack-nav]")`);
		await page.browser.evaluate(`${app}?.click()`);
		await page.browser.click('[data-slack-nav="#inbox"]');
		let count = 0;
		for (const handle of ["atlas", "reviewer", "log-hunter"]) {
			await w.post(w.owner, channel, `Test data: @${handle} get the report checked.`);
			count++;
			await page.browser.wait(`document.querySelectorAll('[data-slack-item="approval"]').length === ${count}`);
		}
		assert.deepEqual(await asked(), ["atlas", "reviewer", "log-hunter"]);
	});

	it("stay under a pointer while messages come in below", async () => {
		await page.browser.click('[data-slack-nav="#test-data"]');
		await page.browser.wait(`document.querySelectorAll("[data-slack-asking] [data-slack-approve]").length === 3`);
		await new Promise((resolve) => setTimeout(resolve, 1500));
		const at = () =>
			page.browser.evaluate<{ x: number; y: number }>(`(() => {
				const r = [...document.querySelectorAll("[data-slack-asking] [data-slack-approve]")].at(-1).getBoundingClientRect();
				return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
			})()`);
		const before = await at();
		await page.browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...before });
		await page.browser.wait(`document.querySelector("[data-slack-asking]:hover")`);
		const text = Array.from({ length: 16 }, (_, line) => `Test line ${line}`).join("\n");
		await w.post(w.owner, channel, text);
		await new Promise((resolve) => setTimeout(resolve, 1500));
		assert.deepEqual(await at(), before);
		const has = `document.querySelector("[data-slack-messages]").textContent.includes("Test line 15")`;
		assert.equal(await page.browser.evaluate(has), false);
		// The pointer gone, what waited shows, and the newest is followed again.
		await page.browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 700, y: 20 });
		await page.browser.wait(has);
		await w.post(w.owner, channel, `${text} again`);
		await page.browser.wait(`document.querySelector("[data-slack-messages]").textContent.includes("15 again")`);
		await new Promise((resolve) => setTimeout(resolve, 500));
		assert.notDeepEqual(await at(), before);
	});
});
