// v0.9 in a real browser: export and delete, and every page checked for accessibility in both schemes at three widths.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type OpenedPage, openPage, owner, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { pluginCopy } from "./copy.ts";
import { type World, world } from "./world.ts";

const AXE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const js = JSON.stringify;

describe("v0.9 pages", () => {
	let page: OpenedPage;
	let w: World;
	let channel: WorkspaceId;
	const browser = () => page.browser;
	const wait = (selector: string) => browser().wait(`document.querySelector(${js(selector)})`);
	const read = <T>(code: string) => browser().evaluate<T>(code);
	const click = (selector: string) => browser().click(selector);
	const go = (nav: string) => click(`[data-slack-nav="${nav}"]`);
	const size = (width: number) =>
		browser().call("Emulation.setDeviceMetricsOverride", {
			width,
			height: 900,
			deviceScaleFactor: 1,
			mobile: width < 500,
		});
	const shot = async (name: string) => {
		const folder = process.env.SLACK_SHOTS;
		if (folder === undefined) return;
		mkdirSync(folder, { recursive: true });
		await new Promise((resolve) => setTimeout(resolve, 800));
		const { data } = (await browser().call("Page.captureScreenshot", { format: "png" })) as { data: string };
		writeFileSync(`${folder}/${name}.png`, Buffer.from(data, "base64"));
	};
	const start = async () => {
		await page.open("/");
		const app = `[...document.querySelectorAll("a, button")].find((e) => e.textContent.trim() === "Pi Slack")`;
		await browser().wait(`${app} !== undefined || document.querySelector("[data-slack]")`);
		await read(`${app}?.click()`);
		await wait("[data-slack]");
	};

	before(async () => {
		page = await openPage(
			{
				plugins: [await pluginCopy(), TEST_MODEL_PROVIDER],
				as: (server, ctx) => owner(server, ctx),
				viewport: { width: 1440, height: 900, phone: false },
				colorScheme: "dark",
				ownServer: "v9",
			},
			context,
		);
		w = await world(["Test answer from the scripted model."], page.server);
		channel = await w.channel("test-data");
		await w.roster(w.owner, channel, "add", { members: [await w.agent("atlas"), await w.agent("reviewer")] });
		await w.post(w.owner, channel, "@atlas Test data: summarize the report.");
		await w.office(w.owner, "manage", "addNote", { text: "Test data: a note" });
		await w.channel("scratch");
		await start();
	});
	after(() => page.close(context));

	/** What axe finds wrong on the page as it stands: rule and where. */
	const faults = async (where: string) => {
		// Entrances finish first: a fading word has no contrast yet.
		await new Promise((resolve) => setTimeout(resolve, 500));
		await read(`${AXE};undefined`);
		const found = await read<string[]>(`axe.run(document, {
			runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
		}).then((r) => r.violations.flatMap((v) => v.nodes.map((n) => v.id + " " + n.target.join(" ") + " " + (n.any[0]?.message ?? "").slice(0, 120))))`);
		const wide = await read<boolean>("document.documentElement.scrollWidth > innerWidth");
		return [...found, ...(wide ? ["scrolls sideways"] : [])].map((each) => `${where}: ${each}`);
	};

	it("has nothing for axe to find, dark and light, at three widths", async () => {
		const all: string[] = [];
		const places: [string, string, string][] = [
			["channel", "#test-data", "[data-slack-answer]"],
			["inbox", "#inbox", "[data-slack]"],
			["agents", "Agents", "[data-slack]"],
			["tools", "Tools", "[data-slack-tools]"],
			["help", "Help", "[data-slack-help-filters]"],
		];
		for (const scheme of ["dark", "light"] as const) {
			await browser().colorScheme(scheme);
			for (const width of [1440, 768, 390]) {
				await size(width);
				await start();
				for (const [name, nav, ready] of places) {
					if (width < 500 || !(await read(`document.querySelector('[data-slack-nav="${nav}"]') !== null`))) {
						// A phone shows one thing at a time: back to the list first.
						await read(`document.querySelector('[aria-label="Back"]')?.click()`);
					}
					if (!(await read(`document.querySelector('[data-slack-nav="${nav}"]') !== null`))) continue;
					await go(nav);
					await wait(ready);
					all.push(...(await faults(`${scheme} ${width} ${name}`)));
					await shot(`a11y-${scheme}-${width}-${name}`);
				}
			}
		}
		await size(1440);
		await browser().colorScheme("dark");
		assert.deepEqual(all, []);
	});

	it("would find a fault if there were one", async () => {
		await start();
		await read(`document.body.append(Object.assign(document.createElement("img"), { src: "data:," }))`);
		assert.match((await faults("probe")).join(), /image-alt/);
	});

	const key = async (name: string, code: number, text = "") => {
		const event = { key: name, code: name, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
		await browser().call("Input.dispatchKeyEvent", { type: "keyDown", ...event, ...(text && { text }) });
		await browser().call("Input.dispatchKeyEvent", { type: "keyUp", ...event });
	};
	const focused = () =>
		read<{ name: string; seen: boolean; ring: boolean }>(`(() => {
			const at = document.activeElement;
			const box = at.getBoundingClientRect();
			// The ring may be drawn on the field's frame.
			const ringed = [at, at.parentElement, at.parentElement?.parentElement, at.parentElement?.parentElement?.parentElement].some((each) => {
				if (!each) return false;
				const style = getComputedStyle(each);
				return (style.outlineStyle !== "none" && style.outlineWidth !== "0px") || style.boxShadow !== "none" || each.matches(":focus-within") && each !== at && style.borderStyle !== "none";
			});
			return { name: at.getAttribute("aria-label") ?? (at.textContent.trim().slice(0, 30) || at.tagName), seen: box.width > 0 && box.height > 0, ring: ringed };
		})()`);

	it("is run by keyboard: every stop shows, and a closed dialog gives focus back", async () => {
		await start();
		await go("#test-data");
		await wait("[data-slack-answer]");
		const names: string[] = [];
		const lost: string[] = [];
		for (let i = 0; i < 45; i++) {
			await key("Tab", 9);
			const at = await focused();
			// Past the last stop the page itself holds focus for one press.
			if (await read("document.activeElement === document.body")) continue;
			names.push(at.name);
			if (!at.seen || !at.ring) lost.push(`${at.name} ${at.seen ? "no ring" : "unseen"}`);
		}
		for (const wanted of ["#test-data", "Add members", "Delete…"])
			assert.ok(names.includes(wanted), `${wanted} in ${names.join(" | ")}`);
		assert.deepEqual(lost, []);
		for (const [open, shown] of [
			["Delete…", "[data-slack-delete]"],
			["Add members", "[data-slack-picker]"],
		] as const) {
			await read(`[...document.querySelectorAll("button")].find((b) => b.textContent === ${js(open)}).focus()`);
			await key("Enter", 13, "\r");
			await wait(`${shown}[open]`);
			assert.ok(await read(`!!document.activeElement.closest("dialog")`), `${open}: focus inside`);
			// A picker's open list takes the first Escape.
			for (let i = 0; i < 2 && (await read(`!!document.querySelector(${js(shown)})`)); i++) await key("Escape", 27);
			await browser().wait(`!document.querySelector(${js(shown)})`);
			assert.equal((await focused()).name, open);
		}
	});

	it("says what a delete takes, exports first if asked, and removes", async () => {
		await start();
		await go("#test-data");
		await wait('[data-slack-data="channel"] button');
		const press = (label: string) =>
			read(
				`[...document.querySelectorAll('[data-slack-data] button')].find((b) => b.textContent === ${js(label)}).click()`,
			);
		await press("Export");
		await wait("[data-slack-exported]");
		await press("Delete…");
		await wait("[data-slack-delete]");
		assert.match(
			await read(`document.querySelector("[data-slack-delete]").textContent`),
			/1 thread.*can't be undone/s,
		);
		assert.equal(await read(`document.activeElement.textContent`), "Cancel");
		assert.deepEqual(await faults("delete dialog"), []);
		await shot("delete-channel");
		await click("[data-slack-delete-confirm]");
		await browser().wait(`!document.querySelector('[data-slack-nav="#test-data"]')`);
		assert.ok(await read(`!!document.querySelector('[data-slack-nav="#scratch"]')`));
	});
});
