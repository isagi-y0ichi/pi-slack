// Environments in a real browser: the composer's chip, the page, the detail, the approval card, a phone; and no token
// or key in anything the page was sent.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { callAnswer, type OpenedPage, openPage, owner, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { pluginCopy } from "./copy.ts";
import { environment, environmentPlugins, fake } from "./env.ts";
import { type World, world } from "./world.ts";

let page: OpenedPage;
let w: World;
let channel: WorkspaceId;
let service: Awaited<ReturnType<typeof fake>>;

const SCRIPT = [
	callAnswer("env_services_restart", { environment: "prod-demo", service: "billing" }),
	"Test reply from the scripted model.",
];

before(async () => {
	service = await fake();
	page = await openPage(
		{
			plugins: [await pluginCopy(), ...(await environmentPlugins()), TEST_MODEL_PROVIDER],
			as: (server, ctx) => owner(server, ctx),
			viewport: { width: 1440, height: 900, phone: false },
			colorScheme: "dark",
			ownServer: "seeds its own workspace",
		},
		context,
	);
	w = await world(SCRIPT, page.server);
	await page.browser.call("Page.addScriptToEvaluateOnNewDocument", { source: TAP });
	channel = await w.channel("test-data");
	await w.roster(w.owner, channel, "add", { members: [await w.agent("atlas"), await w.agent("reviewer")] });
	const rules = [{ level: "channel", channel }];
	for (const [name, production] of [
		["stage-demo", false],
		["prod-demo", true],
	] as const) {
		const id = await environment(w, service, name, { production });
		await w.office(w.owner, "manage", "setGrant", { thing: id, rules });
	}
});
after(async () => {
	await page.close(context);
	await service.close();
});

const js = JSON.stringify;
/** Keeps what every socket of a page receives, as text. */
const TAP = `(() => {
	const Real = window.WebSocket;
	window.__frames = [];
	const keep = async (data) => {
		window.__frames.push(typeof data === "string" ? data : new TextDecoder().decode(data instanceof Blob ? await data.arrayBuffer() : data));
	};
	window.WebSocket = class extends Real {
		constructor(...args) {
			super(...args);
			this.addEventListener("message", (event) => void keep(event.data));
		}
	};
})()`;
const wait = (selector: string) => page.browser.wait(`document.querySelector(${js(selector)})`);
const read = <T>(code: string) => page.browser.evaluate<T>(code);
async function shot(name: string) {
	const folder = process.env.SLACK_SHOTS;
	if (folder === undefined) return;
	mkdirSync(folder, { recursive: true });
	await new Promise((resolve) => setTimeout(resolve, 1200));
	const { data } = (await page.browser.call("Page.captureScreenshot", { format: "png" })) as { data: string };
	writeFileSync(`${folder}/${name}.png`, Buffer.from(data, "base64"));
}
async function go(nav: string) {
	await page.open("/");
	const app = `[...document.querySelectorAll("a, button")].find((e) => e.textContent.trim() === "Pi Slack")`;
	await page.browser.wait(`${app} !== undefined || document.querySelector("[data-slack-nav]")`);
	await read(`${app}?.click()`);
	await page.browser.click(`[data-slack-nav="${nav}"]`);
}
/** Picks the environment named `name` in the select, as a person choosing it would. */
const pick = (name: string) =>
	read(`(() => {
		const select = document.querySelector("[data-slack-env-picker]");
		const option = [...select.options].find((o) => o.textContent.startsWith(${js(name)}));
		Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, option.value);
		select.dispatchEvent(new Event("change", { bubbles: true }));
	})()`);
/** What the page holds, and what it was last sent of the environments. */
const seen = () =>
	read<string>(`document.documentElement.outerHTML + JSON.stringify(localStorage) + (window.__frames ?? []).join("")`);
async function clean() {
	const html = await seen();
	for (const secret of [service.key, ...service.tokens()]) assert.ok(!html.includes(secret), "a secret on the page");
}

describe("environments on the page", () => {
	it("offers them by the paperclip, none picked, production said in words and never remembered", async () => {
		await go("#test-data");
		await wait("[data-slack-env-picker]");
		await page.browser.wait(`document.querySelector("[data-slack-env-picker]").options.length === 3`);
		assert.equal(await read(`document.querySelector("[data-slack-env-picker]").value`), "");
		await pick("stage-demo");
		await shot("picker");
		assert.match(await read(`JSON.stringify(localStorage)`), /isagi\.slack\.env\./);
		await pick("prod-demo");
		assert.match(
			await read(`document.querySelector("[data-slack-env-picker]").selectedOptions[0].textContent`),
			/Production/,
		);
		assert.doesNotMatch(await read(`JSON.stringify(localStorage)`), /isagi\.slack\.env\./);
		await page.browser.click("[data-slack-composer]");
		await page.browser.type("[data-slack-composer]", "Test data: @atlas restart the billing service.");
		await shot("picker-production");
		await page.browser.click("[data-slack-send]");
		await wait('[data-slack-message] [data-slack-env="prod-demo"]');
		await page.browser.wait(`document.querySelector("[data-slack-env-picker]").value === ""`);
		await clean();
	});

	it("shows the card with the environment first, and in the thread its chip", async () => {
		await wait("[data-env-approval]");
		const card = await read<string>(`document.querySelector("[data-env-approval]").innerText`);
		assert.match(card, /^.{0,4}prod-demo/s);
		assert.match(card, /production/i);
		assert.match(card, /POST http:\/\/127\.0\.0\.1:\d+\/api\/services\/billing\/restart/);
		assert.match(card, /Restart the billing service/);
		await read(`document.querySelector('[data-slack-thread="atlas"]').click()`);
		await wait("[data-slack-thread-head]");
		await page.browser.wait(`document.querySelector("[data-env-approval] [data-env-approve]")`);
		await shot("approval-env");
		assert.equal(service.services.get("billing")!.restarts, 0);
		// A card that just arrived or moved takes no press for a moment.
		await new Promise((resolve) => setTimeout(resolve, 1500));
		await page.browser.click("[data-env-approve]");
		// Production takes a second press, and a double click is one.
		await page.browser.wait(`document.querySelector('[data-env-approve="confirm"]')`);
		await new Promise((resolve) => setTimeout(resolve, 1000));
		await page.browser.click("[data-env-approve]");
		await page.browser.wait(`document.body.innerText.includes("Test reply from the scripted model.")`);
		assert.equal(service.services.get("billing")!.restarts, 1);
		await clean();
	});

	it("lists them in rows of one height, and a detail page with rules, secrets, test and audit", async () => {
		await go("Environments");
		await wait('[data-slack-env-row="stage-demo"]');
		await page.browser.wait(`document.body.innerText.includes("Token valid until")`);
		const heights = await read<number[]>(
			`[...document.querySelectorAll("[data-slack-env-row]")].map((e) => e.offsetHeight)`,
		);
		assert.equal(new Set(heights).size, 1);
		await shot("environments");
		await page.browser.click('[data-slack-env-row="prod-demo"]');
		await wait('[data-env-settings="prod-demo"]');
		await wait("[data-env-test]");
		// It opens on the channel that grants it, with the grant showing.
		await page.browser.wait(`document.querySelector("[data-slack-env-scope]").value !== "all"`);
		await shot("environment-detail-top");
		await page.browser.click("[data-env-test]");
		await wait('[data-env-result="true"]');
		assert.match(await read(`document.querySelector("[data-env-secret]").textContent`), /Saved/);
		assert.equal(await read(`document.querySelectorAll('[data-env-secret] input[value]:not([value=""])').length`), 0);
		assert.equal(await read(`document.querySelector('[data-env-rule="Changes:allow"]').disabled`), true);
		await page.browser.wait(`document.querySelector("[data-env-audit]").innerText.includes("approved by")`);
		await shot("environment-detail");
		await read(`document.querySelector("[data-env-audit]").scrollIntoView()`);
		await shot("environment-detail-lower");
		await clean();
	});

	it("was sent the environments' names in frames, never a token or a key; nor is one on disk", async () => {
		await go("Environments");
		await wait('[data-slack-env-row="stage-demo"]');
		const frames = await read<string>(`(window.__frames ?? []).join("")`);
		assert.match(frames, /stage-demo/, "the frames were not seen");
		await clean();
		const disk = readdirSync(page.server.dataDir, { recursive: true, withFileTypes: true })
			.filter((each) => each.isFile())
			.map((each) => readFileSync(join(each.parentPath, each.name), "latin1"));
		assert.ok(disk.length > 0);
		for (const secret of [service.key, ...service.tokens()]) {
			for (const form of [secret, Buffer.from(secret).toString("base64"), encodeURIComponent(secret)])
				assert.ok(!disk.some((text) => text.includes(form)), "a secret on disk in the clear");
		}
	});

	it("fits a phone", async () => {
		const phone = { width: 390, height: 844, deviceScaleFactor: 1, mobile: true };
		await go("#test-data");
		await page.browser.call("Emulation.setDeviceMetricsOverride", phone);
		await page.browser.wait(`document.querySelector('[data-slack="phone"]')`);
		await read(`document.querySelector('[data-slack-nav="#test-data"]')?.click()`);
		await wait("[data-slack-env-picker]");
		await page.browser.wait(`document.querySelector("[data-slack-env-picker]").options.length === 3`);
		await pick("prod-demo");
		await shot("phone-env");
		const wide = await read<number>(`document.documentElement.scrollWidth`);
		assert.ok(wide <= 390, `page is ${wide} wide`);
		await page.browser.call("Emulation.clearDeviceMetricsOverride", {});
		assert.ok(channel);
	});
});
