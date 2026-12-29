// The approval card in a real browser: each kind of call, hidden characters, the call as sent, and a decision.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, Workspace, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import { callAnswer, type OpenedPage, openPage, owner, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { askKey } from "../grants.ts";
import { pluginCopy } from "./copy.ts";
import { type World, world } from "./world.ts";

let page: OpenedPage;
let w: World;
let channel: WorkspaceId;

const SCRIPT = [
	callAnswer("bash", { command: "echo 'test data'\u200b && ls -la ./reports", timeout: 30 }),
	callAnswer("edit", {
		path: "/tmp/test-data/retry.yaml",
		edits: [{ oldText: "retries: 2\nbackoff: 5s", newText: "retries: 4\nbackoff: 10s\njitter: true" }],
	}),
	callAnswer("write", {
		path: "/tmp/test-data/notes.md",
		content: Array.from({ length: 24 }, (_, at) => `Test line ${at + 1}`).join("\n"),
	}),
	"Test reply from the scripted model.",
];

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
	w = await world(SCRIPT, page.server);
	channel = await w.channel("test-data");
	const members = [await w.agent("atlas"), await w.agent("reviewer"), await w.agent("log-hunter")];
	await w.roster(w.owner, channel, "add", { members });
	const made = await w.as(w.owner, async (ctx) => {
		const place = withTicks(await ctx.get(Workspace, { workspace: channel }), "make")!;
		return place.makeThing(
			{ kind: "pi.tools.coding" as never, name: "Coding", input: { disabled: [] } as never },
			ctx,
		);
	});
	const rules = [{ level: "channel", channel }];
	await w.office(w.owner, "manage", "setGrant", { thing: made.thing as string, rules });
	await w.office(w.owner, "manage", "setGrant", { thing: askKey(made.thing as string), rules });
});
after(() => page.close(context));

const js = JSON.stringify;
const wait = (selector: string) => page.browser.wait(`document.querySelector(${js(selector)})`);
const text = (selector: string) =>
	page.browser.evaluate<string>(`document.querySelector(${js(selector)})?.textContent ?? ""`);
async function shot(name: string) {
	const folder = process.env.SLACK_SHOTS;
	if (folder === undefined) return;
	await new Promise((resolve) => setTimeout(resolve, 1200));
	const { data } = (await page.browser.call("Page.captureScreenshot", { format: "png" })) as { data: string };
	writeFileSync(`${folder}/${name}.png`, Buffer.from(data, "base64"));
}
async function go(nav: string) {
	await page.open("/");
	const app = `[...document.querySelectorAll("a, button")].find((e) => e.textContent.trim() === "Pi Slack")`;
	await page.browser.wait(`${app} !== undefined || document.querySelector("[data-slack-nav]")`);
	await page.browser.evaluate(`${app}?.click()`);
	await page.browser.click(`[data-slack-nav="${nav}"]`);
}

/** Waits until what `selector` finds stands still: a press on a card that just moved decides nothing. */
async function settled(selector: string) {
	// A click scrolls to its button first, which moves it too.
	await page.browser.evaluate(`document.querySelector(${js(selector)}).scrollIntoView({ block: "nearest" })`);
	const at = () =>
		page.browser.evaluate<number>(`document.querySelector(${js(selector)}).getBoundingClientRect().top`);
	for (let before = Number.NaN, now = await at(); now !== before; now = await at()) {
		before = now;
		await new Promise((resolve) => setTimeout(resolve, 900));
	}
}

describe("the approval card", () => {
	it("shows each call in its own form, nothing left out, and takes the decision", async () => {
		await go("#test-data");
		const card = (handle: string) => `[data-slack-asking="${handle}"]`;
		for (const handle of ["atlas", "reviewer", "log-hunter"]) {
			await w.post(w.owner, channel, `Test data: @${handle} get the report checked.`);
			await wait(`${card(handle)} [data-slack-call]`);
		}
		// The script starts anew for each agent: denying a call brings its next one.
		const turnDown = async (handle: string, next: string) => {
			await settled(`${card(handle)} [data-slack-deny]`);
			await page.browser.click(`${card(handle)} [data-slack-deny]`);
			await wait(`${card(handle)} [data-slack-call="${next}"]`);
		};
		await turnDown("reviewer", "edit");
		await turnDown("log-hunter", "edit");
		await turnDown("log-hunter", "write");
		const bash = card("atlas");
		assert.match(await text(bash), /@atlas wants to run a command/);
		assert.match(await text(`${bash} [data-slack-hidden]`), /1 hidden character/);
		assert.equal(await text(`${bash} mark`), "\\u{200B}");
		assert.match(await text(`${bash} dl`), /30/);
		await page.browser.click(`${bash} [data-slack-raw]`);
		assert.match(await text(`${bash} [data-slack-args]`), /"command"/);
		await page.browser.click(`${bash} [data-slack-raw]`);

		const signs = await page.browser.evaluate<string>(
			`[...document.querySelectorAll('${card("reviewer")} [data-sign]')].map((e) => e.dataset.sign).join("")`,
		);
		assert.equal(signs, "--+++");
		await shot("cards");

		const write = card("log-hunter");
		assert.match(await text(`${write} [data-slack-call-more]`), /24 lines/);
		await page.browser.click(`${write} [data-slack-call-more]`);
		assert.match(await text(`${write} [data-slack-call-more]`), /less/);
		await go("#inbox");
		await wait('[data-slack-item="approval"] [data-slack-call]');
		await shot("inbox-cards");
		await go("#test-data");
		await wait(`${bash} [data-slack-call]`);
		await page.browser.evaluate(`document.querySelector('[data-slack-thread="atlas"]').click()`);
		await wait("[data-slack-thread-head]");
		await page.browser.wait(`document.querySelectorAll('[data-slack-call="command"]').length === 2`);
		await shot("thread-card");
		if (process.env.SLACK_SHOTS !== undefined) {
			const phone = { width: 390, height: 844, deviceScaleFactor: 2, mobile: true };
			await page.browser.call("Emulation.setDeviceMetricsOverride", phone);
			await page.open("/");
			const press = (find: string) => page.browser.wait(`(() => { const e = ${find}; e?.click(); return !!e; })()`);
			await press(`[...document.querySelectorAll("a, button")].find((e) => e.textContent.trim() === "Pi Slack")`);
			await page.browser.wait(`document.querySelector("[data-slack-nav], button[aria-label='Back']")`);
			await page.browser.evaluate(
				`document.querySelector("[data-slack-nav]") ?? document.querySelector("button[aria-label='Back']").click()`,
			);
			await press(`document.querySelector('[data-slack-nav="#inbox"]')`);
			await wait('[data-slack-item="approval"] [data-slack-call]');
			await shot("phone-card");
			await page.browser.call("Emulation.setDeviceMetricsOverride", {
				width: 1440,
				height: 1100,
				deviceScaleFactor: 1,
				mobile: false,
			});
			await go("#test-data");
		}
		// After a load the cards fill in one by one and move those around them: press once they all stand still.
		await page.browser.wait(`document.querySelectorAll('[data-slack-asking] [data-slack-call]').length === 3`);
		await settled(`${bash} [data-slack-deny]`);
		// Something arrives above and the card moves under the pointer: that press decides nothing, and says so.
		const statusOf = async () =>
			(
				await w.server(async (root) => {
					const { SlackStore } = await import("../store.ts");
					const store = await root.get(SlackStore, {});
					const thread = (await store.allOpened({}, root)).find((each) => each.handle === "atlas");
					return store.allApprovals({ session: thread!.session }, root);
				})
			).map((each) => each.status);
		const pressAfterMove = `(() => {
			const card = document.querySelector('${bash}');
			const button = card.querySelector("[data-slack-approve]");
			card.style.marginBlockStart = "60px";
			button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
		})()`;
		await page.browser.evaluate(pressAfterMove);
		await wait(`${bash} [data-slack-moved]`);
		assert.deepEqual(await statusOf(), ["open"]);
		await page.browser.evaluate(`document.querySelector('${bash}').style.marginBlockStart = ""`);
		await settled(`${bash} [data-slack-deny]`);
		await page.browser.click(`${bash} [data-slack-deny]`);
		await wait(`${bash} [data-slack-call="edit"]`);
		assert.deepEqual(page.browser.errors, []);
	});
});
