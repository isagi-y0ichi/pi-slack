// In a real browser, on a test server with a scripted model: the picker's keys, the search chips, the tools grid that
// does not move, day dividers in two time zones, thread counts, unread dots and notes.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type OpenedPage, openPage, owner, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { pluginCopy } from "./copy.ts";
import { SCRIPT, said, seed } from "./seed.ts";
import { type World, world } from "./world.ts";

let page: OpenedPage;
let w: World;
let channel: WorkspaceId;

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
	w = await world(SCRIPT, page.server);
	({ channel } = await seed(w));
});
after(() => page.close(context));

const $ = (selector: string) => JSON.stringify(selector);
const count = (selector: string) => page.browser.evaluate<number>(`document.querySelectorAll(${$(selector)}).length`);
const wait = (selector: string) => page.browser.wait(`document.querySelector(${$(selector)})`);
const attr = (selector: string, name: string) =>
	page.browser.evaluate<string | null>(`document.querySelector(${$(selector)})?.getAttribute(${$(name)}) ?? null`);
const texts = (selector: string) =>
	page.browser.evaluate<string[]>(`[...document.querySelectorAll(${$(selector)})].map((e) => e.textContent)`);

const CODES: Record<string, number> = {
	ArrowUp: 38,
	ArrowDown: 40,
	ArrowLeft: 37,
	ArrowRight: 39,
	Home: 36,
	End: 35,
	Backspace: 8,
	Enter: 13,
	Escape: 27,
	" ": 32,
};
async function press(key: string, modifiers = 0) {
	const text = key === " " ? " " : key === "Enter" ? "\r" : undefined;
	const event = { key, code: key === " " ? "Space" : key, windowsVirtualKeyCode: CODES[key], modifiers };
	await page.browser.call("Input.dispatchKeyEvent", { type: "keyDown", ...event, ...(text ? { text } : {}) });
	await page.browser.call("Input.dispatchKeyEvent", { type: "keyUp", ...event });
}

/** Loads the page anew and opens Pi Slack, then the row `nav` of its sidebar. */
async function go(nav: string) {
	await page.open("/");
	const app = `[...document.querySelectorAll("a, button")].find((e) => e.textContent.trim() === "Pi Slack")`;
	await page.browser.wait(`${app} !== undefined || document.querySelector("[data-slack-nav]")`);
	await page.browser.evaluate(`${app}?.click()`);
	await page.browser.click(`[data-slack-nav="${nav}"]`);
}

describe("add agents", () => {
	it("is a multi-select combobox worked from the keyboard", async () => {
		await w.agent("deploy-ops");
		await w.agent("scribe");
		await go("#test-data");
		await wait("[data-slack-pane]");
		const add = `[...document.querySelectorAll("[data-slack-pane] button")].find((e) => e.textContent === "Add members")`;
		await page.browser.wait(`${add} !== undefined`);
		await page.browser.evaluate(`${add}.click()`);
		const box = '[data-slack-picker] [role="combobox"]';
		await wait("[data-slack-option]");
		assert.equal(await attr('[data-slack-picker] [role="listbox"]', "aria-multiselectable"), "true");
		const handles = () =>
			page.browser.evaluate<string[]>(
				`[...document.querySelectorAll("[data-slack-option]")].map((e) => e.dataset.slackOption)`,
			);
		const chosen = () => texts('[role="option"][aria-selected="true"] span:nth-of-type(3)');
		const order = await handles();
		assert.deepEqual(order, ["deploy-ops", "scribe"]);
		await page.browser.click(box);
		await press("Enter");
		await press("ArrowDown");
		await press(" ");
		await page.browser.wait(`document.querySelector("[data-slack-count]")?.textContent.startsWith("2")`);
		assert.deepEqual(await chosen(), ["@deploy-ops", "@scribe"]);
		// Rows stay where they were.
		assert.deepEqual(await handles(), order);
		assert.match((await texts("[data-slack-picker] output"))[0]!, /2/);
		await press("Home");
		await press("Enter");
		assert.deepEqual(await chosen(), ["@scribe"]);
		await press("End");
		await press("ArrowUp");
		await press("Enter");
		await press("Backspace");
		await page.browser.wait(`document.querySelector("[data-slack-count]")?.textContent.startsWith("1")`);
		await press("Escape");
		assert.equal(await attr(box, "aria-expanded"), "false");
		assert.equal(await count("[data-slack-picker]"), 1, "the dialog stays");
		await page.browser.type(box, "scr");
		assert.deepEqual(await handles(), ["scribe"]);
		await page.browser.click("[data-slack-count] button");
		assert.equal(await count("[data-slack-count]"), 0);
	});
});

describe("search chips", () => {
	const input = "[data-slack-search]";
	const chips = () =>
		page.browser.evaluate<string[]>(
			`[...document.querySelectorAll("[data-slack-chip]")].map((e) => e.dataset.slackChip)`,
		);
	/** What copying the whole field puts on the clipboard. */
	const copied = () =>
		page.browser.evaluate<string>(`(() => {
			const data = new DataTransfer();
			const box = document.querySelector(${$(input)});
			box.select();
			box.dispatchEvent(new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }));
			return data.getData("text/plain");
		})()`);
	const paste = (text: string) =>
		page.browser.evaluate(`(() => {
			const data = new DataTransfer();
			data.setData("text/plain", ${$(text)});
			document.querySelector(${$(input)}).dispatchEvent(
				new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
		})()`);

	it("round-trips the query through chips", async () => {
		await go("#test-data");
		await page.browser.click(input);
		const query = 'from:me in:#test-data -has:link "run finished" yesterday';
		await paste(query);
		assert.deepEqual(await chips(), ["from:me", "in:#test-data", "-has:link", '"run finished"']);
		assert.equal(await count("[data-slack-chip][data-negated]"), 1);
		assert.equal(await copied(), query);
		await page.browser.click(input);
		await press("End");
		await press("Enter");
		await page.browser.wait(`document.querySelector("[data-slack-results]")?.textContent.includes("1 result")`);
		assert.equal(await copied(), query);
	});

	it("selects, deletes and edits chips", async () => {
		await go("#test-data");
		await page.browser.click(input);
		await paste("from:me on:2025-13-40");
		assert.equal(await count("[data-slack-chip][data-error]"), 1);
		await press("Backspace");
		assert.equal(await count("[data-slack-chip][data-selected]"), 1);
		await press("Backspace");
		assert.deepEqual(await chips(), ["from:me"]);
		await press("ArrowLeft");
		await page.browser.call("Input.insertText", { text: "x " });
		assert.equal(await copied(), "x from:me");
		await page.browser.click('[data-slack-chip="from:me"]');
		assert.equal(await page.browser.evaluate(`document.querySelector(${$(input)}).value`), "from:me");
		assert.equal(await count("[data-slack-chip]"), 0);
	});
});

describe("tools grid", () => {
	const boxes = () =>
		page.browser.evaluate<string>(
			`JSON.stringify([...document.querySelectorAll("[data-slack-matrix] tr, [data-slack-matrix] th, [data-slack-matrix] td")]
				.map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }))`,
		);
	const states = () =>
		page.browser.evaluate<Record<string, string>>(
			`Object.fromEntries([...document.querySelectorAll("[data-slack-matrix] [data-slack-cell]")]
				.map((e) => [e.dataset.slackCell, e.dataset.state]))`,
		);

	it("moves nothing when grants change", async () => {
		await go("Tools");
		await wait("[data-slack-matrix] [data-slack-cell]");
		await page.browser.evaluate(`(() => {
			const select = document.querySelector("[data-slack-scope]");
			select.value = [...select.options].find((o) => o.textContent === "#test-data").value;
			select.dispatchEvent(new Event("change", { bubbles: true }));
		})()`);
		await wait('[data-slack-matrix] [data-slack-cell="Docs|channel"]');
		const before = await boxes();
		const start = await states();
		const press = async (cell: string) => {
			const selector = `[data-slack-matrix] [data-slack-cell=${JSON.stringify(cell)}]`;
			const was = await attr(selector, "data-state");
			await page.browser.click(selector);
			await page.browser.wait(`document.querySelector(${$(selector)}).dataset.state !== ${$(was!)}`);
			assert.equal(await boxes(), before, `after ${cell}`);
		};
		// Agent to agent is the one tool nobody has at first.
		await press("Agent to agent|everyone");
		assert.equal((await states())["Agent to agent|admin"], "inherited");
		await press("Agent to agent|everyone");
		await press("Agent to agent|channel");
		await press("Docs|everyone");
		assert.equal((await states())["Docs|channel"], "off");
		await press("Docs|everyone");
		await press("Agent to agent|channel");
		assert.deepEqual(await states(), start);
		assert.equal(await count('[data-slack-matrix] tr[data-slack-tool="Coding tools"] [role="img"]'), 1);
		assert.equal(await count('[data-slack-matrix] tr[data-slack-tool="Terminal tools"] [role="img"]'), 1);
	});
});

describe("days", () => {
	it("divides at the reader's midnight and names the year of another", async () => {
		const other = await w.channel("test-midnight");
		const midnight = await w.logOf(other);
		// Kolkata's midnight is 18:30 UTC.
		await said(w, midnight, Date.parse("2025-03-10T18:28:00Z"), "Test data: just before");
		await said(w, midnight, Date.parse("2025-03-10T18:32:00Z"), "Test data: just after");
		const seen = async (timezoneId: string) => {
			await page.browser.call("Emulation.setTimezoneOverride", { timezoneId });
			await go("#test-midnight");
			await page.browser.wait(`document.querySelectorAll("[data-slack-message]").length === 2`);
			return texts("[data-slack-day] > h3");
		};
		const utc = await seen("UTC");
		assert.equal(utc.length, 1);
		assert.match(utc[0]!, /Monday.*March.*2025|Monday.*2025/);
		assert.equal(await count("[data-slack-message][data-head]"), 1);
		const kolkata = await seen("Asia/Kolkata");
		assert.equal(kolkata.length, 2);
		assert.equal(await count("[data-slack-message][data-head]"), 2);
		await page.browser.call("Emulation.setTimezoneOverride", { timezoneId: "" });
	});
});

describe("threads and unread", () => {
	it("counts each thread's messages and people, and clears the dot once read", async () => {
		await go("Tools");
		await w.post(w.owner, channel, "@atlas Test data: please check the report.");
		await wait('[data-slack-nav="#test-data"][data-unread]');
		await page.browser.click('[data-slack-nav="#test-data"]');
		await page.browser.wait(`!document.querySelector('[data-slack-nav="#test-data"][data-unread]')`);
		for (const handle of ["atlas", "reviewer"]) {
			const row = `[data-slack-thread="${handle}"]`;
			await page.browser.wait(`document.querySelector(${$(row)})?.textContent.includes("2 messages")`);
			assert.equal(await count(`${row} [data-slack-faces] > *`), 2);
		}
		// Each answer shows once, under the message that asked, and is still found.
		await page.browser.wait(`document.querySelectorAll("[data-slack-answer]").length === 2`);
		const loose = await texts("[data-slack-message] > div:last-child > div:first-child strong");
		assert.ok(!loose.includes("@atlas") && !loose.includes("@reviewer"), loose.join());
		await page.browser.click("[data-slack-search]");
		await page.browser.call("Input.insertText", { text: "scripted model " });
		await press("Enter");
		await page.browser.wait(`document.querySelector("[data-slack-result]")?.textContent.includes("scripted model")`);
		await go("#test-data");
		await page.browser.click('[data-slack-thread="atlas"]');
		await wait("[data-slack-thread-head]");
		assert.match((await texts("[data-slack-thread-head]"))[0]!, /2 messages/);
	});
});

describe("moving about quickly", () => {
	it("stays on a search started before the channel's address arrived, and still follows Back", async () => {
		await w.channel("elsewhere");
		await go("#test-data");
		await wait('[data-slack-nav="#elsewhere"]');
		// In one go: the channel's own navigation is still under way.
		await page.browser.evaluate(`(async () => {
			document.querySelector('[data-slack-nav="#elsewhere"]').click();
			const field = document.querySelector("input[data-slack-search], [data-slack-search] input");
			field.focus();
			Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, "report ");
			field.dispatchEvent(new Event("input", { bubbles: true }));
			await Promise.resolve();
			field.form.requestSubmit();
		})()`);
		await wait("[data-slack-results]");
		await page.browser.evaluate(`new Promise((done) => setTimeout(done, 2000))`);
		assert.equal(await count("[data-slack-results]"), 1, "the results stayed");
		await page.browser.click('[data-slack-nav="Tools"]');
		await wait('[data-slack-nav="Tools"][aria-current="page"]');
		await page.browser.click('[data-slack-nav="#test-data"]');
		await wait('[data-slack-nav="#test-data"][aria-current="page"]');
		await page.browser.evaluate(`new Promise((done) => setTimeout(done, 1000))`);
		await page.browser.evaluate("history.back()");
		await page.browser.wait(`!document.querySelector('[data-slack-nav="#test-data"][aria-current="page"]')`);
	});
});

describe("notes", () => {
	it("are edited and deleted", async () => {
		await go(`${w.owner.name} (you)`);
		await page.browser.type('textarea[placeholder="Write a note"]', "first draft");
		await press("Enter");
		await page.browser.wait(`document.querySelector("[data-slack-message]")?.textContent.includes("first draft")`);
		const button = (label: string) =>
			`[...document.querySelectorAll("[data-slack-message] button")].find((e) => e.textContent === ${$(label)})`;
		await page.browser.evaluate(`${button("Edit")}.click()`);
		await page.browser.evaluate(`document.querySelector("[data-slack-message] textarea").select()`);
		await page.browser.call("Input.insertText", { text: "second draft" });
		await page.browser.evaluate(`${button("Save")}.click()`);
		await page.browser.wait(`document.querySelector("[data-slack-message]")?.textContent.includes("second draft")`);
		await page.browser.wait(`document.querySelector("[data-slack-message] textarea") === null`);
		assert.match((await texts("[data-slack-message]"))[0]!, /edited/);
		// Off while the save is out: a press then would be lost.
		await page.browser.wait(`!${button("Delete")}.disabled`);
		await page.browser.evaluate(`${button("Delete")}.click()`);
		await page.browser.wait(`document.querySelector("[data-slack-message]") === null`);
		assert.deepEqual(page.browser.errors, []);
	});
});

describe("composer", () => {
	const field = "[data-slack-composer]";
	const height = () => page.browser.evaluate<number>(`document.querySelector(${$(field)}).offsetHeight`);
	const value = () => page.browser.evaluate<string>(`document.querySelector(${$(field)}).value`);

	it("grows from one line to eight, takes Shift+Enter as a new line and sends on Enter", async () => {
		await go("#test-data");
		await wait(field);
		const one = await height();
		await page.browser.click(field);
		await page.browser.call("Input.insertText", { text: "line" });
		assert.equal(await height(), one);
		await press("Enter", 8);
		assert.equal(await value(), "line\n");
		assert.ok((await height()) > one);
		await page.browser.call("Input.insertText", { text: "more\n".repeat(20) });
		const full = await height();
		assert.ok(full < one + 8 * 26, `${full}`);
		await page.browser.call("Input.insertText", { text: "end\n" });
		assert.equal(await height(), full);
		await press("Enter");
		await page.browser.wait(`document.querySelector(${$(field)}).value === ""`);
		assert.equal(await height(), one);
	});
});

describe("the inbox channel", () => {
	it("is first in Channels, has no composer and filters", async () => {
		await go("#inbox");
		await wait("[data-slack-inbox]");
		assert.equal((await texts("[data-slack-nav]"))[0]!.startsWith("#inbox"), true);
		assert.equal(await count("[data-slack-composer]"), 0);
		await wait('[data-slack-item="finished"]');
		await page.browser.click('[data-slack-filter="needs"]');
		assert.equal(await count('[data-slack-item="finished"]'), 0);
		await page.browser.click('[data-slack-filter="all"]');
		const runs = (await w.opened()).length;
		await page.browser.click("[data-slack-search]");
		await page.browser.call("Input.insertText", { text: "in:#inbox @atlas " });
		await press("Enter");
		await wait('[data-slack-results] [data-slack-item="finished"]');
		assert.equal((await w.opened()).length, runs, "the inbox starts no one");
		await go("#inbox");
		await wait('[data-slack-item="finished"]');
		await page.browser.evaluate(`document.querySelector('[data-slack-item="finished"] button').click()`);
		await wait("[data-slack-thread-head]");
	});
});

// Last: it stops the server, so that a save fails.
describe("a grant that is not saved", () => {
	it("is taken back, with a line saying why", async () => {
		await go("Tools");
		const cell = '[data-slack-matrix] [data-slack-cell="Docs|everyone"]';
		await wait(cell);
		const was = await attr(cell, "data-state");
		await page.server.stop(context);
		await page.browser.click(cell);
		await page.browser.wait(`document.querySelector('[role="alert"]')?.textContent.length > 0`);
		assert.equal(await attr(cell, "data-state"), was);
	});
});
