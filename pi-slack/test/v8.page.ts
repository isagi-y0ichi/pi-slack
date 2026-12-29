// v0.8 in a real browser: the first run, the calmer pane, readable answers, message actions, progress, denying with a
// reason, density and help.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, Workspace, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import { callAnswer, type OpenedPage, openPage, owner, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { askKey } from "../grants.ts";
import { MODIFIERS } from "../search-query.ts";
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

const PHONE = { width: 390, height: 844, deviceScaleFactor: 1, mobile: true };
const done = (step: string) => `[data-slack-step="${step}"][data-done]`;

describe("the first run, with no model", () => {
	let page: OpenedPage;
	const { wait, read, click, shot, start, go } = helpers(() => page);
	before(async () => {
		page = await open([await pluginCopy()], "a new Pi");
		await start();
	});
	after(() => page.close(context));

	it("lists four steps and ticks them from what is there", async () => {
		await wait('[data-slack-step="model"]');
		assert.equal(await read(`document.querySelectorAll("[data-slack-step]").length`), 4);
		assert.equal(await read(`document.querySelectorAll("[data-slack-step][data-done]").length`), 0);
		// The checklist says it; a second notice above it would say it twice.
		assert.equal(await read(`document.querySelectorAll('[data-slack-banner="model"]').length`), 0);
		// The buttons share one column: same left edge, same width, and one of them stands out.
		const edges = await read<string[]>(
			`[...document.querySelectorAll("[data-slack-steps] li > button")].map((b) => { const r = b.getBoundingClientRect(); return Math.round(r.left) + ":" + Math.round(r.width); })`,
		);
		assert.equal(edges.length, 4);
		assert.equal(new Set(edges).size, 1, edges.join(" "));
		await shot("getting-started");
		await page.browser.call("Emulation.setDeviceMetricsOverride", PHONE);
		await page.browser.wait(`document.querySelector('[data-slack="phone"]')`);
		await shot("phone-start");
		assert.ok((await read<number>(`document.documentElement.scrollWidth`)) <= 390);
		await page.browser.call("Emulation.clearDeviceMetricsOverride", {});
		await page.browser.wait(`document.querySelector('[data-slack="desktop"]')`);

		await click('[data-slack-step="channel"] button');
		await wait("[data-slack] nav input");
		await page.browser.type("[data-slack] nav input", "project");
		await page.browser.enter();
		await wait(done("channel"));
		// An empty channel says what it lacks once the checklist is put away.
		await click("[data-slack-dismiss]");
		await wait('[data-slack-step="members"]');
		await wait('[data-slack-banner="model"]');
		assert.equal(await read(`document.querySelectorAll("[data-slack-step][data-done]").length`), 0);
		await shot("empty-channel");
	});

	it("makes a starter agent only when pressed, and grants it nothing", async () => {
		await go("Agents");
		await wait('[data-slack-starter="lead"]');
		assert.equal(await read(`document.querySelectorAll("[data-slack-agent]").length`), 0);
		await click('[data-slack-starter="lead"] button');
		await wait('[data-slack-agent="lead"]');
		await click('[data-slack-starter="reviewer"] button');
		await wait('[data-slack-agent="reviewer"]');
		assert.equal(await read(`document.querySelectorAll('[data-slack-starter="lead"]').length`), 0);
	});

	it("keeps the pane calm: a menu by keyboard, and a question before the admin goes", async () => {
		await go("#project");
		await click('[data-slack-step="members"] button');
		await wait("[data-slack-details]");
		await read(
			`[...document.querySelectorAll("[data-slack-details] button")].find((b) => /Add members|Add agents/.test(b.textContent)).click()`,
		);
		await wait("[data-slack-picker] input");
		for (const handle of ["lead", "reviewer"])
			await read(
				`[...document.querySelectorAll("[data-slack-picker] [role=option]")].find((o) => o.textContent.includes(${js(handle)})).click()`,
			);
		await read(`[...document.querySelectorAll("[data-slack-picker] button")].at(-1).click()`);
		await wait('[data-slack-member="reviewer"]');
		await page.browser.wait(`!document.querySelector('[data-slack-step="members"]')`);
		await read(`document.querySelector('[data-slack-member-menu="lead"]').focus()`);
		await page.browser.enter();
		await wait("[data-slack-member-popup]");
		await shot("member-menu");
		await page.browser.escape();
		await page.browser.wait(`!document.querySelector("[data-slack-member-popup]")`);
		await page.browser.wait(`document.activeElement?.dataset.slackMemberMenu === "lead"`);
		await page.browser.enter();
		await wait("[data-slack-member-popup]");
		await read(
			`[...document.querySelectorAll("[data-slack-member-popup] [role=menuitem]")].find((e) => e.textContent === "Remove").click()`,
		);
		await wait("[data-slack-remove]");
		await read(`document.querySelector("[data-slack-remove] button").click()`);
		await wait('[data-slack-member="lead"]');
	});

	it("says once that no model is connected, and small under the message", async () => {
		await page.browser.type("[data-slack-composer]", "@lead Test data: plan the release.");
		await click("[data-slack-send]");
		await wait('[data-slack-thread="lead"]');
		await page.browser.wait(
			`document.querySelector('[data-slack-thread="lead"]').textContent.includes("Waiting for a model")`,
		);
		assert.equal(await read(`document.querySelectorAll("[data-slack-banner]").length`), 1);
		assert.equal(await read(`document.querySelectorAll("[data-slack-messages] a[href*=settings]").length`), 0);
		await shot("channel");
	});
});

const ANSWER = [
	"## Service report",
	"",
	"| Service | State | Restarts | Owner |",
	"| --- | --- | --- | --- |",
	"| billing | healthy | 0 | payments |",
	"| search | degraded | 3 | platform |",
	"",
	"- Restart search",
	"- Watch it for ten minutes",
	"",
	"```ts",
	'const state: string = "degraded";',
	"```",
	"",
	"[the runbook](https://docs.example@files.example/runbook) ![a chart](https://files.example/chart.png)",
	"",
	"Raw <b>tags</b> stay words.",
	"",
	'<img src="https://files.example/x.png" onerror="alert(1)"><script>alert(1)</script><iframe src="https://files.example"></iframe>',
].join("\n");

const TYPED = "Test data: 2 * 3 * 4 and <b>not bold</b>\n# not a heading\n1) as typed";

describe("answers and messages", () => {
	let page: OpenedPage;
	let w: World;
	let channel: WorkspaceId;
	const { wait, read, shot, start, go } = helpers(() => page);
	before(async () => {
		page = await open([await pluginCopy(), TEST_MODEL_PROVIDER], "scripted answers");
		w = await world([ANSWER], page.server);
		channel = await w.channel("test-data");
		await w.roster(w.owner, channel, "add", { members: [await w.agent("atlas"), await w.agent("reviewer")] });
		await start();
		await go("#test-data");
		await wait("[data-slack-composer]");
	});
	after(() => page.close(context));

	it("draws an answer's Markdown safely, and typed words as typed", async () => {
		await w.post(w.owner, channel, "@atlas Test data: summarize the service report.");
		await w.post(w.owner, channel, TYPED);
		await wait('[data-slack-answer="atlas"] table');
		const answer = `document.querySelector('[data-slack-answer="atlas"]')`;
		assert.equal(await read(`${answer}.querySelectorAll("li").length`), 2);
		assert.ok(await read(`${answer}.querySelector("pre") !== null`));
		assert.ok(
			await read(
				`[...${answer}.querySelectorAll("pre button, figure button, [data-slack-markdown] button")].length > 0`,
			),
		);
		assert.equal(await read(`document.querySelectorAll("[data-slack-messages] :is(img, script, iframe)").length`), 0);
		assert.equal(
			await read(
				`[...${answer}.querySelectorAll("[data-slack-markdown] :is(b, strong, u, del)")].map((e) => e.outerHTML).join()`,
			),
			"",
		);
		assert.ok(await read(`${answer}.textContent.includes("Raw <b>tags</b> stay words.")`));
		// The link and the picture's link both say where they go.
		assert.equal(
			await read(`[...${answer}.querySelectorAll("[data-slack-host]")].map((e) => e.dataset.slackHost).join()`),
			"files.example,files.example",
		);
		assert.ok(
			await read(
				`[...${answer}.querySelectorAll("a")].every((a) => a.target === "_blank" && a.rel.includes("noopener"))`,
			),
		);
		const typed = await read<string>(`[...document.querySelectorAll("[data-slack-message]")].at(-1).innerText`);
		for (const line of TYPED.split("\n")) assert.ok(typed.includes(line), line);
		await read(`[...${answer}.querySelectorAll("button")].find((b) => b.textContent === "Show more")?.click()`);
		await read(`${answer}.scrollIntoView({ block: "start" })`);
		// The picture for people leaves out the raw HTML the checks above need.
		await read(
			`for (const each of ${answer}.querySelectorAll("p")) if (each.textContent.includes("<img")) each.style.display = "none"`,
		);
		await shot("answer");
	});

	it("offers actions that move nothing: save, ask and a link that opens the message", async () => {
		const row = `[...document.querySelectorAll("[data-slack-message]")].at(-1)`;
		const places = `JSON.stringify([...document.querySelectorAll("[data-slack-message]")].map((e) => { const r = e.getBoundingClientRect(); return [r.top, r.height, r.width]; }))`;
		const before = await read(places);
		await read(`${row}.focus()`);
		await page.browser.wait(
			`getComputedStyle(${row}.querySelector("[data-slack-actions]")).visibility === "visible"`,
		);
		assert.equal(await read(places), before);
		await read(`${row}.querySelector('[data-slack-action="save"]').click()`);
		await page.browser.wait(`${row}.querySelector("[data-slack-actions]").textContent.includes("Saved")`);
		await read(`${row}.querySelector('[data-slack-action="ask"]').click()`);
		await page.browser.wait(`document.querySelector("[data-slack-composer]").value.startsWith("> ")`);
		await page.browser.wait(`document.activeElement?.hasAttribute("data-slack-composer")`);
		const id = await read<string>(`${row}.dataset.slackId`);
		const path = await read<string>(`location.pathname.split("/-/")[0] + location.search`);
		const [base, query] = path.split("?");
		await go("Agents");
		await page.open(`${base}/-/message/${id}${query === undefined ? "" : `?${query}`}`);
		await page.browser.wait(`document.activeElement?.dataset.slackId === ${js(id)}`);
		await go("Root (you)").catch(() => read(`document.querySelector('[data-slack-nav$="(you)"]').click()`));
		await page.browser.wait(`document.querySelector("[data-slack-notes]")?.textContent.includes("not a heading")`);
	});

	it("is compact when asked, and remembers it; help lists every filter", async () => {
		await go("#test-data");
		await wait("[data-slack-answer]");
		const tall = `document.querySelector('[data-slack-nav="#test-data"]').offsetHeight`;
		const before = await read<number>(tall);
		await go("Help");
		await wait("[data-slack-help-filters]");
		assert.equal(await read(`document.querySelectorAll("[data-slack-help-filters] dt").length`), MODIFIERS.length);
		await shot("help");
		await read(`(() => {
			const select = document.querySelector("[data-slack-density]");
			Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, "compact");
			select.dispatchEvent(new Event("change", { bubbles: true }));
		})()`);
		await start();
		await go("#test-data");
		await wait("[data-slack-answer]");
		assert.ok((await read<number>(tall)) < before);
		// A picture and the name beside it keep their distance.
		const gap = await read<number>(`(() => {
			const row = document.querySelector("[data-slack-messages] [data-slack-message][data-head]");
			const face = row.firstElementChild.firstElementChild.getBoundingClientRect();
			const name = row.querySelector("strong").getBoundingClientRect();
			return name.left - face.right;
		})()`);
		assert.ok(gap >= 6, `the name is ${gap}px from the picture`);
		await shot("compact");
		await page.browser.colorScheme("light");
		await shot("light-channel");
		await go("Tools");
		await wait("[data-slack-tools]");
		await shot("light-tools");
		await page.browser.colorScheme("dark");
	});

	it("shows a message's actions to a held finger, and keeps a wide answer inside a phone", async () => {
		await start();
		await go("#test-data");
		await wait("[data-slack-answer] table");
		await page.browser.call("Emulation.setDeviceMetricsOverride", PHONE);
		await page.browser.wait(`document.querySelector('[data-slack="phone"] [data-slack-answer] table')`);
		assert.ok(await read("document.documentElement.scrollWidth <= innerWidth"), "the page does not scroll sideways");
		const row = `document.querySelector("[data-slack-messages] [data-slack-message][data-head]")`;
		const shown = `getComputedStyle(${row}.querySelector(":scope > [data-slack-actions]")).visibility`;
		assert.equal(await read(shown), "hidden");
		await read(`${row}.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }))`);
		await page.browser.wait(`${shown} === "visible"`);
		// Nothing lies over them: not the day's date either.
		assert.ok(
			await read(
				`[...${row}.querySelectorAll(":scope > [data-slack-actions] button")].every((button) => { const box = button.getBoundingClientRect(); return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + 4)); })`,
			),
		);
		await shot("phone-actions");
	});

	it("says the Pi can't be reached, once it can't", async () => {
		await page.browser.call("Emulation.clearDeviceMetricsOverride", {});
		await page.browser.wait(`document.querySelector('[data-slack="desktop"] [data-slack-composer]')`);
		assert.equal(await read(`document.querySelectorAll('[data-slack-banner="offline"]').length`), 0);
		await page.server.stop(context);
		await wait('[data-slack-banner="offline"]');
		await shot("offline");
	});
});

const CALL = callAnswer("bash", { command: "echo test-data" });

describe("progress and a denial with a reason", () => {
	let page: OpenedPage;
	let w: World;
	let channel: WorkspaceId;
	const { wait, read, click, shot, start, go } = helpers(() => page);
	before(async () => {
		page = await open([await pluginCopy(), TEST_MODEL_PROVIDER], "a tool that asks");
		w = await world([CALL, CALL, "Test reply from the scripted model."], page.server);
		channel = await w.channel("test-data");
		await w.roster(w.owner, channel, "add", { members: [await w.agent("atlas")] });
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
		await start();
		await go("#test-data");
		await wait("[data-slack-composer]");
	});
	after(() => page.close(context));

	it("says what it waits for, passes the reason on, and does not ask for the same call again", async () => {
		await w.post(w.owner, channel, "@atlas Test data: check the service.");
		await wait('[data-slack-asking="atlas"] [data-slack-reason]');
		await page.browser.wait(
			`document.querySelector('[data-slack-thread="atlas"]').textContent.includes("Waiting for your approval")`,
		);
		await page.browser.type('[data-slack-asking="atlas"] [data-slack-reason]', "Use the staging copy instead.");
		await shot("deny-reason");
		await read(
			`[...document.querySelectorAll("[role=tab]")].find((tab) => tab.textContent.trim() === "Work").click()`,
		);
		await page.browser.wait(
			`document.querySelector('[data-slack-work="atlas"]')?.textContent.includes("Waiting for your approval")`,
		);
		await read(`document.querySelector('[data-slack-deny]').scrollIntoView({ block: "nearest" })`);
		// A press on a card that moved just now decides nothing (still.ts).
		await new Promise((resolve) => setTimeout(resolve, 1000));
		await click('[data-slack-asking="atlas"] [data-slack-deny]');
		await page.browser.wait(
			`document.querySelector('[data-slack-answer="atlas"]')?.textContent.includes("Test reply")`,
		);
		assert.equal(await read(`document.querySelectorAll('[data-slack-asking]').length`), 0, "asked again");
		await click('[data-slack-thread="atlas"]');
		await wait("[data-slack-conversation]");
		const approvals = await w.server(async (root) => {
			const { SlackStore } = await import("../store.ts");
			const store = await root.get(SlackStore, {});
			const [thread] = await store.allOpened({}, root);
			return store.allApprovals({ session: thread!.session }, root);
		});
		assert.deepEqual(
			approvals.map((each) => each.status),
			["denied"],
		);
	});
});
