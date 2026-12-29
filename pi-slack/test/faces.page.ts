// Picking an agent's icon, and the room between messages, in a real browser.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type OpenedPage, openPage, owner, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { FACES } from "../faces.ts";
import { pluginCopy } from "./copy.ts";
import { type World, world } from "./world.ts";

const js = JSON.stringify;
function helpers(of: () => OpenedPage) {
	const browser = () => of().browser;
	const wait = (selector: string) => browser().wait(`document.querySelector(${js(selector)})`);
	const read = <T>(code: string) => browser().evaluate<T>(code);
	const click = (selector: string) => browser().click(selector);
	const shot = async (name: string) => {
		const folder = process.env.SLACK_SHOTS;
		if (folder === undefined) return;
		mkdirSync(folder, { recursive: true });
		await new Promise((resolve) => setTimeout(resolve, 1200));
		const { data } = (await browser().call("Page.captureScreenshot", { format: "png" })) as { data: string };
		writeFileSync(`${folder}/${name}.png`, Buffer.from(data, "base64"));
	};
	const start = async () => {
		await of().open("/");
		const app = `[...document.querySelectorAll("a, button")].find((e) => e.textContent.trim() === "Pi Slack")`;
		await browser().wait(`${app} !== undefined || document.querySelector("[data-slack]")`);
		await read(`${app}?.click()`);
		await wait("[data-slack]");
	};
	const go = async (nav: string) => {
		await click(`[data-slack-nav="${nav}"]`);
	};
	return { wait, read, click, shot, start, go };
}

const open = (plugins: string[], name: string) =>
	openPage(
		{
			plugins,
			as: (server, ctx) => owner(server, ctx),
			viewport: { width: 1440, height: 900, phone: false },
			colorScheme: "dark",
			ownServer: name,
		},
		context,
	);

describe("an agent's icon and the room between messages", () => {
	let page: OpenedPage;
	let w: World;
	let channel: WorkspaceId;
	const { wait, read, click, shot, start, go } = helpers(() => page);
	/** The drawing of a face, as its squares. */
	const drawn = (within: string) =>
		read<string>(`document.querySelector(${js(within)}).querySelector("svg").innerHTML`);
	const save = () =>
		read(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Save").click()`);
	before(async () => {
		page = await open([await pluginCopy(), TEST_MODEL_PROVIDER], "icons");
		w = await world(["Test data: one thing changed.", "Test data: nothing else to report."], page.server);
		channel = await w.channel("test-data");
		await w.roster(w.owner, channel, "add", { members: [await w.agent("atlas")] });
		await start();
	});
	after(() => page.close(context));

	it("is picked while making an agent, by name and by keyboard", async () => {
		await go("Agents");
		await read(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "New agent").click()`);
		await wait("[data-slack-face]");
		assert.equal(await read(`document.querySelectorAll("[data-slack-face]").length`), FACES.length + 1);
		assert.ok(await read(`document.querySelector('[data-slack-face="0"] input').checked`), "automatic to begin with");
		assert.equal(
			await read(`new Set([...document.querySelectorAll("[data-slack-face] input")].map((e) => e.ariaLabel)).size`),
			FACES.length + 1,
		);
		assert.equal(
			await read(
				`[...document.querySelectorAll('[data-slack-face="0"] rect')].every((e) => !/undefined|-0/.test(e.outerHTML) && getComputedStyle(e).fill !== "rgb(0, 0, 0)")`,
			),
			true,
			"the automatic face has its colour",
		);
		await page.browser.type('[data-slack-field="handle"]', "pilot");
		const at = FACES.findIndex(({ id }) => id === "rocket");
		await click(`[data-slack-face="${101 + at}"]`);
		await page.browser.wait(`document.querySelector('[data-slack-face="${101 + at}"] input').checked`);
		await shot("icon-picker");
		const picked = await drawn(`[data-slack-face="${101 + at}"]`);
		await read(
			`[...document.querySelector("[data-slack-face]").closest("[role=dialog]").querySelectorAll("button")].at(-1).click()`,
		);
		await wait('[data-slack-agent="pilot"]');
		await page.browser.wait(`document.querySelector('[data-slack-agent="pilot"] svg').innerHTML === ${js(picked)}`);
		await shot("agents");
	});

	it("changes later, and goes back to automatic", async () => {
		await click('[data-slack-agent="pilot"]');
		await wait("[data-slack-profile]");
		const before = await drawn("[data-slack-profile]");
		const edit = `[...document.querySelectorAll("[data-slack-profile] button")].find((b) => b.textContent.trim() === "Edit")`;
		await read(`${edit}.click()`);
		await wait('[data-slack-face="101"]');
		await click('[data-slack-face="101"]');
		await shot("icon-edit");
		await save();
		const now = `document.querySelector("[data-slack-profile] svg").innerHTML`;
		await page.browser.wait(`${now} !== ${js(before)}`);
		const pi = await drawn("[data-slack-profile]");
		await page.browser.wait(`document.querySelector('[data-slack-face="101"] input').checked`);
		await click('[data-slack-face="0"]');
		await save();
		await page.browser.wait(`${now} !== ${js(pi)} && ${now} !== ${js(before)}`);
	});

	it("leaves more room between two messages than inside one, in both densities", async () => {
		await go("#test-data");
		await wait("[data-slack-composer]");
		await w.post(w.owner, channel, "@atlas Test data: what changed since yesterday?");
		await page.browser.wait(
			`document.querySelector('[data-slack-answer="atlas"]')?.textContent.includes("one thing")`,
		);
		await w.post(w.owner, channel, "@atlas Test data: and what about the other one?");
		await page.browser.wait(`document.querySelectorAll('[data-slack-answer="atlas"]').length === 2`);
		/** From what is above the second message's name to it, and from that name to its text. */
		const room = () =>
			read<{ between: number; inside: number }>(`(() => {
				const answer = document.querySelector('[data-slack-answer="atlas"]').getBoundingClientRect();
				const row = [...document.querySelectorAll("[data-slack-messages] [data-slack-message][data-head]")].at(-1);
				const name = row.querySelector("strong").getBoundingClientRect();
				const text = [...row.querySelectorAll("*")].findLast((e) => e.children.length === 0 && e.textContent.includes("other one"));
				return { between: name.top - answer.bottom, inside: text.getBoundingClientRect().top - name.bottom };
			})()`);
		const comfortable = await room();
		await shot("messages");
		assert.ok(comfortable.between >= 16 && comfortable.between >= 2 * comfortable.inside, js(comfortable));
		await go("Help");
		await wait("[data-slack-density]");
		await read(`(() => {
			const select = document.querySelector("[data-slack-density]");
			Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, "compact");
			select.dispatchEvent(new Event("change", { bubbles: true }));
		})()`);
		await go("#test-data");
		await page.browser.wait(`document.querySelectorAll('[data-slack-answer="atlas"]').length === 2`);
		const compact = await room();
		await shot("messages-compact");
		assert.ok(compact.between >= 10 && compact.between >= 2 * compact.inside, js(compact));
	});

	it("fits a phone", async () => {
		await go("Agents");
		await page.browser.call("Emulation.setDeviceMetricsOverride", {
			width: 390,
			height: 844,
			deviceScaleFactor: 1,
			mobile: true,
		});
		await wait('[data-slack="phone"]');
		const add = `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "New agent")`;
		await page.browser.wait(`${add} !== undefined`);
		await read(`${add}.click()`);
		await wait("[data-slack-face]");
		await shot("icon-picker-phone");
		assert.ok(
			await read(
				`[...document.querySelectorAll("[data-slack-face]")].every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= 390; })`,
			),
		);
	});
});
