// In a real browser with a real sign-in: files attached, dropped and pasted, their signed addresses followed; Pi Slack
// in the command menu; and a direct message found by search.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { type OpenedPage, openPage, owner, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { pluginCopy } from "./copy.ts";
import { seed } from "./seed.ts";
import { type World, world } from "./world.ts";

let page: OpenedPage;
let w: World;

before(async () => {
	page = await openPage(
		{
			plugins: [await pluginCopy(), TEST_MODEL_PROVIDER],
			as: (server, ctx) => owner(server, ctx),
			viewport: { width: 1440, height: 900, phone: false },
			colorScheme: "dark",
			ownServer: "seeds its own workspace",
		},
		context,
	);
	w = await world(["The giraffe is in the yard."], page.server);
	await seed(w);
});
after(() => page.close(context));

const $ = (selector: string) => JSON.stringify(selector);
const wait = (selector: string) => page.browser.wait(`document.querySelector(${$(selector)})`);
async function go(nav: string) {
	await page.open("/");
	const app = `[...document.querySelectorAll("a, button")].find((e) => e.textContent.trim() === "Pi Slack")`;
	await page.browser.wait(`${app} !== undefined || document.querySelector("[data-slack-nav]")`);
	await page.browser.evaluate(`${app}?.click()`);
	await page.browser.click(`[data-slack-nav="${nav}"]`);
}
/** Hands `files` (name and text, or a tiny picture) to the composer by the file input, a drop or a paste. */
const hand = (by: "input" | "drop" | "paste", files: readonly string[]) =>
	page.browser.evaluate(`(async () => {
		const data = new DataTransfer();
		for (const name of ${JSON.stringify(files)}) {
			let body = ["<script>document.title='pwned'</script>"];
			if (name.endsWith(".png")) {
				const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 200 });
				const draw = canvas.getContext("2d");
				draw.fillStyle = "#2d7";
				draw.fillRect(0, 0, 320, 200);
				body = [await new Promise((done) => canvas.toBlob(done))];
			}
			data.items.add(new File(body, name));
		}
		const field = document.querySelector("[data-slack-composer]");
		if (${$(by)} === "input") {
			const input = document.querySelector("[data-slack-file-input]");
			input.files = data.files;
			input.dispatchEvent(new Event("change", { bubbles: true }));
		} else if (${$(by)} === "drop")
			field.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
		else field.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
	})()`);
const sendable = `document.querySelector("[data-slack-send]")?.disabled === false`;

describe("attached files", () => {
	it("go by the paperclip, a drop and a paste, and show with a reserved place", async () => {
		await go("#test-data");
		await wait("[data-slack-attach]");
		await hand("input", ["report.html", "gone.txt"]);
		await hand("drop", ["chart.png"]);
		await hand("paste", ["drawing.svg"]);
		await page.browser.wait(sendable);
		await page.browser.click('[data-slack-file-chip="gone.txt"] button');
		await page.browser.wait(`document.querySelectorAll("[data-slack-file-chip]").length === 3`);
		await page.browser.click("[data-slack-send]");
		await page.browser.wait(`document.querySelector('[data-slack-image="chart.png"] img')?.naturalWidth === 320`);
		await wait('[data-slack-file="report.html"] a[href]');
		await page.browser.wait(`document.querySelector("[data-slack-pending]") === null`);
		const box = await page.browser.evaluate<number[]>(
			`(() => { const r = document.querySelector('[data-slack-image="chart.png"]').getBoundingClientRect();
				return [Math.round(r.width), Math.round(r.height)]; })()`,
		);
		assert.deepEqual(box, [240, 160]);
		if (process.env.SLACK_SHOTS !== undefined) {
			await new Promise((resolve) => setTimeout(resolve, 1200));
			const { data } = (await page.browser.call("Page.captureScreenshot", { format: "png" })) as { data: string };
			writeFileSync(`${process.env.SLACK_SHOTS}/attach-log.png`, Buffer.from(data, "base64"));
		}
		// The signed address works, and saves the file rather than showing it.
		const answered = await page.browser.evaluate<string[]>(`(async () => {
			const answer = await fetch(document.querySelector('[data-slack-file="report.html"] a').href);
			return [String(answer.status), answer.headers.get("content-type"), answer.headers.get("content-disposition")];
		})()`);
		assert.equal(answered[0], "200");
		assert.equal(answered[1], "application/octet-stream");
		assert.match(answered[2]!, /^attachment/);
		await wait('[data-slack-pane-files], [data-slack-pane] [role="tab"]');
	});

	it("can be the first thing in a new channel, and wait for the connection", async () => {
		await w.channel("fresh");
		await go("#fresh");
		// At once, before the files' connection need be there.
		await wait("[data-slack-file-input]");
		await hand("input", ["first.txt"]);
		await wait('[data-slack-file-chip="first.txt"]');
		await page.browser.wait(sendable);
		await page.browser.click("[data-slack-send]");
		await wait('[data-slack-file="first.txt"] a[href]');
	});

	it("refuse a sixth and an oversize one in words", async () => {
		await go("#test-data");
		await wait("[data-slack-attach]");
		await hand("input", ["1.txt", "2.txt", "3.txt", "4.txt", "5.txt", "6.txt"]);
		await page.browser.wait(`document.querySelector('[data-slack-pending] [role="alert"]')`);
		await page.browser.wait(`document.querySelectorAll("[data-slack-file-chip]").length === 5`);
		await go("#test-data");
		await wait("[data-slack-attach]");
		await page.browser.evaluate(`(() => {
			const data = new DataTransfer();
			data.items.add(new File([new Uint8Array(10 * 1024 * 1024 + 1)], "big.bin"));
			const input = document.querySelector("[data-slack-file-input]");
			input.files = data.files;
			input.dispatchEvent(new Event("change", { bubbles: true }));
		})()`);
		await wait('[data-slack-file-chip="big.bin"][data-error="large"]');
		assert.equal(await page.browser.evaluate(sendable), false);
	});
});

describe("the command menu and direct message search", () => {
	const menu = async (query: string, pick: string) => {
		const key = {
			key: "k",
			code: "KeyK",
			windowsVirtualKeyCode: 75,
			modifiers: process.platform === "darwin" ? 4 : 2,
		};
		await page.browser.call("Input.dispatchKeyEvent", { type: "keyDown", ...key });
		await page.browser.call("Input.dispatchKeyEvent", { type: "keyUp", ...key });
		await page.browser.wait(`document.activeElement?.tagName === "INPUT"`);
		await page.browser.call("Input.insertText", { text: query });
		const option = `[...document.querySelectorAll('[role="option"]')].find((e) => e.textContent.startsWith(${$(pick)}))`;
		await page.browser.wait(option);
		await page.browser.evaluate(`${option}.click()`);
	};
	it("goes to Notes, a channel and an agent from another page, and finds what was said there", async () => {
		await page.open("/");
		// Keys do nothing until the page has drawn.
		await page.browser.wait(
			`[...document.querySelectorAll("a, button")].some((e) => e.textContent.trim() === "Pi Slack")`,
		);
		await menu("Notes to self", "Notes to self");
		await wait("[data-slack-notes]");
		await menu("test-data", "#test-data");
		await wait("[data-slack-messages]");
		await menu("Notes to self", "Notes to self");
		await wait("[data-slack-notes]");
		await menu("atlas", "@atlas");
		await wait('[data-slack] [data-slack-nav="atlas"][aria-current="page"]');
		await page.browser.wait(
			`document.querySelector("[data-slack] main [contenteditable], [data-slack] main textarea")`,
		);
		await page.browser.evaluate(
			`document.querySelector("[data-slack] main [contenteditable], [data-slack] main textarea").focus()`,
		);
		await page.browser.call("Input.insertText", { text: "where is the zebra" });
		const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
		await page.browser.call("Input.dispatchKeyEvent", { type: "keyDown", ...enter, text: "\r" });
		await page.browser.call("Input.dispatchKeyEvent", { type: "keyUp", ...enter });
		await page.browser.wait(`document.querySelector("[data-slack] main").textContent.includes("giraffe")`);
		await page.browser.click("[data-slack-search]");
		await page.browser.call("Input.insertText", { text: "zebra " });
		await page.browser.call("Input.dispatchKeyEvent", { type: "keyDown", ...enter, text: "\r" });
		await page.browser.call("Input.dispatchKeyEvent", { type: "keyUp", ...enter });
		await wait("[data-slack-results] [data-slack-result] button");
		await page.browser.evaluate(`document.querySelector("[data-slack-result] button").click()`);
		// The direct message opens (that it lands on the message is tried in v6.page.ts).
		await page.browser.wait(`document.querySelector("[data-slack] main").textContent.includes("zebra")`);
	});
});
