// In a real browser: more than a page arriving while away, a send that fails, and a long channel.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	type OpenedPage,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { say, summarize } from "../sessions.ts";
import { SlackStore } from "../store.ts";
import { pluginCopy } from "./copy.ts";
import { said, seed } from "./seed.ts";
import { type World, world } from "./world.ts";

let page: OpenedPage;
let w: World;
let log: string;

/** Lets the test cut the page's connections and keep them from coming back. */
const CUT = `(() => {
	const Real = WebSocket, open = new Set();
	window.WebSocket = class extends Real {
		constructor(url, protocols) {
			super(window.slackCut ? "ws://127.0.0.1:1/" : url, protocols);
			open.add(this);
		}
	};
	window.slackDrop = (cut) => { window.slackCut = cut; if (cut) for (const each of open) each.close(); };
})()`;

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
	w = await world(["ok."], page.server);
	({ log } = await seed(w));
	await page.browser.call("Page.addScriptToEvaluateOnNewDocument", { source: CUT });
});
after(() => page.close(context));

const wait = (selector: string) => page.browser.wait(`document.querySelector(${JSON.stringify(selector)})`);
const run = <T>(script: string) => page.browser.evaluate<T>(script);
const rows = () => run<number>(`document.querySelectorAll("[data-slack-id]").length`);
const held = () => run<number>(`Number(document.querySelector("[data-slack-loaded]").dataset.slackLoaded)`);
const texts = () => run<string>(`document.querySelector("[data-slack-messages]").textContent`);
const shot = async (name: string) => {
	if (process.env.SLACK_SHOTS === undefined) return;
	await new Promise((resolve) => setTimeout(resolve, 1200));
	const { data } = (await page.browser.call("Page.captureScreenshot", { format: "png" })) as { data: string };
	writeFileSync(`${process.env.SLACK_SHOTS}/${name}.png`, Buffer.from(data, "base64"));
};
async function open(name: string) {
	await page.open("/");
	const app = `[...document.querySelectorAll("a, button")].find((e) => e.textContent.trim() === "Pi Slack")`;
	await page.browser.wait(`${app} !== undefined || document.querySelector("[data-slack-nav]")`);
	await run(`${app}?.click()`);
	await page.browser.click(`[data-slack-nav="${name}"]`);
	await wait("[data-slack-id]");
}
let written = 0;
const write = async (count: number) => {
	for (let i = 0; i < count; i++, written++) await said(w, log, Date.now() - 1000 + written, `line ${written}.`);
};
const type = (text: string) =>
	run(`document.querySelector("[data-slack-composer]").focus()`).then(() =>
		page.browser.call("Input.insertText", { text }),
	);

describe("messages that arrive while the page is away", () => {
	it("are all there afterwards, the far ones a press away", async () => {
		await open("#test-data");
		const before = await held();
		await run(`window.slackDrop(true)`);
		await write(320);
		await run(`window.slackDrop(false)`);
		await page.browser.wait(`document.querySelector("[data-slack-messages]")?.textContent.includes("line 319.")`);
		// Whether the page kept what it held or read again, nothing is skipped without saying so.
		const missed = await run<boolean>(`new Promise((done) => setTimeout(() =>
			done(document.querySelector("[data-slack-missed] button") !== null), 3000))`);
		console.log(`held before ${before}, after ${await held()}, a break: ${missed}`);
		// The break is in its place, above the window: earlier messages are shown until it is reached.
		if (!missed) {
			await run(`document.querySelector("[data-slack-earlier]")?.click()`);
			await wait("[data-slack-missed] button");
		}
		await run(`document.querySelector("[data-slack-missed]").scrollIntoView({ block: "center" })`);
		await shot("missed");
		const label = await run<string>(`document.querySelector("[data-slack-missed] button").textContent`);
		assert.equal(label, "Load 70 missed messages");
		await run(`document.querySelector("[data-slack-missed] button").click()`);
		await page.browser.wait(`document.querySelector("[data-slack-missed]") === null`);
		// The break goes when its loading begins; its pages come one after another.
		for (let i = 0; i < 100 && (await held()) !== before + 320; i++)
			await new Promise((resolve) => setTimeout(resolve, 100));
		assert.equal(await held(), before + 320);
	});
});

describe("a send that fails", () => {
	it("keeps the words and sends them once when retried", async () => {
		await open("#test-data");
		await type("sent exactly once");
		await run(`window.slackDrop(true)`);
		await page.browser.click("[data-slack-send]");
		await wait("[data-slack-retry]");
		assert.equal(await run(`document.querySelector("[data-slack-composer]").value`), "sent exactly once");
		await shot("retry");
		await run(`window.slackDrop(false); window.dispatchEvent(new Event("online"))`);
		await page.browser.wait(`(() => {
			const button = document.querySelector("[data-slack-retry] button");
			button?.click();
			return document.querySelector("[data-slack-composer]").value === "";
		})()`);
		await page.browser.wait(`document.querySelector("[data-slack-retry]") === null`);
		const sent = (await w.messages(log)).filter((each) => each.text === "sent exactly once");
		assert.equal(sent.length, 1);
	});
});

describe("a long channel", () => {
	it("keeps a window of rows in the page, without jumps", async () => {
		await write(700 - written);
		await open("#test-data");
		assert.ok((await rows()) <= 200);
		// Older pages, one press at a time: the rows in sight stay where they are.
		const box = "document.querySelector('[data-slack-messages]')";
		for (let n = 0; n < 8; n++) {
			await run(`${box}.scrollTop = 0`);
			await wait("[data-slack-older], [data-slack-earlier]");
			const top = `(() => { const b = ${box}.getBoundingClientRect().top;
				const row = [...document.querySelectorAll("[data-slack-id]")].find((e) => e.getBoundingClientRect().bottom > b);
				return [row.dataset.slackId, row.getBoundingClientRect().top]; })()`;
			await new Promise((resolve) => setTimeout(resolve, 400));
			const [id, at] = await run<[string, number]>(top);
			await run(`document.querySelector("[data-slack-older], [data-slack-earlier]").click()`);
			await new Promise((resolve) => setTimeout(resolve, 600));
			const now = await run<number | null>(
				`document.querySelector('[data-slack-id="${id}"]')?.getBoundingClientRect().top ?? null`,
			);
			assert.ok(now === null || Math.abs(now - at) < 3 || n === 0, `row moved ${at} to ${now}`);
			assert.ok((await rows()) <= 200);
		}
		assert.ok((await held()) > 300);
		await wait("[data-slack-later]");
		await shot("long-channel");
		// Back to the end by scrolling.
		await page.browser.wait(`(() => { const box = ${box}; box.scrollTop = box.scrollHeight;
			return document.querySelector("[data-slack-later]") === null; })()`);
		assert.match(await texts(), /line 699\./);
		assert.ok((await rows()) <= 200);
	});
});

describe("an agent tagged with a file", () => {
	it("reads it with its own tool, marked as untrusted", async () => {
		await open("#test-data");
		await run(`(() => {
			const data = new DataTransfer();
			data.items.add(new File(["Test file: the retry budget is 3 attempts.\\n"], "notes.txt"));
			const input = document.querySelector("[data-slack-file-input]");
			input.files = data.files;
			input.dispatchEvent(new Event("change", { bubbles: true }));
		})()`);
		const id = await w.eventually(async () =>
			w.server(async (root) => {
				const store = await root.get(SlackStore, {});
				const scope = (await store.channels({}, root)).find((each) => each.log === log)!.channel;
				return (await store.filesOf({ scope }, root)).find((each) => each.mime !== "")?.id;
			}),
		);
		const script = [callAnswer("read_attached_file", { id }), "Scripted test reply: I read notes.txt."];
		await testModelProvider(w.t, { workspace: w.pi, by: w.owner, script: script as never }, context);
		await type("@atlas what does the attached test file say?");
		await page.browser.wait(`document.querySelector("[data-slack-send]")?.disabled === false`);
		await page.browser.click("[data-slack-send]");
		const session = await w.eventually(async () => (await w.opened()).at(-1)?.session);
		// What the model was handed back by the tool.
		const result = await w.eventually(async () =>
			w.as(w.owner, async (ctx) => {
				const conversation = (await ctx.get(AgentConversation, {
					session: session as never,
					conversation: "1" as never,
				})) as unknown as { entries: (query: object, ctx: unknown) => Promise<{ items: unknown[] }> };
				const { items } = await conversation.entries({ limit: 50, order: "ascending" }, ctx);
				return JSON.stringify(items).match(/Untrusted content of the attached file[^}]*/)?.[0];
			}),
		);
		assert.match(result, /retry budget is 3 attempts/);
		await page.browser.wait(`document.querySelector('[data-slack-answer="atlas"]')`);
		await run(
			`[...document.querySelectorAll("[data-slack-pane] [role=tab], [data-slack-pane] button")].find((e) => e.textContent === "Files")?.click()`,
		);
		await wait("[data-slack-files-info]");
		await shot("agent-file-test");
	});
});

describe("a direct message found by search", () => {
	it("opens at the message, far up as it is", async () => {
		const script = ["Scripted test reply."];
		await testModelProvider(w.t, { workspace: w.pi, by: w.owner, script: script as never }, context);
		const member = (await w.opened()).at(-1)!.member;
		await w.office(w.owner, "keep", "openDm", { member });
		const dm = (await w.opened()).find((each) => each.channel === "")!.session;
		const author = { kind: "person" as const, person: w.owner.person, name: w.owner.name };
		await w.server(async (root) => {
			const answered = async () => (await summarize(root, dm, "atlas")).count;
			for (let n = 0; n < 40; n++) {
				await say(root, dm, n === 1 ? "the pangolin line" : `filler line ${n}`, author, `dm:${n}`);
				for (let i = 0; i < 500 && (await answered()) < n * 2 + 2; i++)
					await new Promise((resolve) => setTimeout(resolve, 10));
			}
		});
		await open("#test-data");
		await page.browser.click("[data-slack-search]");
		await page.browser.call("Input.insertText", { text: "pangolin " });
		const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
		await page.browser.call("Input.dispatchKeyEvent", { type: "keyDown", ...enter, text: "\r" });
		await page.browser.call("Input.dispatchKeyEvent", { type: "keyUp", ...enter });
		await wait("[data-slack-results] [data-slack-result] button");
		await run(`document.querySelector("[data-slack-result] button").click()`);
		// The message is in sight, not only loaded.
		await page.browser.wait(`(() => {
			const main = document.querySelector("[data-slack-conversation]");
			if (main === null) return false;
			const said = [...main.querySelectorAll("*")].find((e) => e.children.length === 0 && e.textContent.includes("pangolin"));
			if (said === undefined) return false;
			const box = said.getBoundingClientRect();
			return box.top > 0 && box.bottom < innerHeight;
		})()`);
	});
});
