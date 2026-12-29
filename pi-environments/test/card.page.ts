// The approval card in a real browser: hidden characters are marked, every header shows, and a press on a card that
// just moved decides nothing.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { callAnswer, type OpenedPage, openPage, owner, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { fakeService } from "../fake/service.ts";
import { pluginCopy } from "./copy.ts";
import { setUp, type World } from "./world.ts";

let page: OpenedPage;
let w: World;
let session = "";

before(async () => {
	const fake = await fakeService({ key: "long-lived-key-7f3a9c21" });
	const plugins = [await pluginCopy(), await pluginCopy("demo"), await pluginCopy("test/probes")];
	page = await openPage(
		{
			plugins: [...plugins, TEST_MODEL_PROVIDER],
			as: (server, ctx) => owner(server, ctx),
			viewport: { width: 1440, height: 900, phone: false },
			colorScheme: "dark",
			ownServer: "seeds its own environment",
		},
		context,
	);
	w = await setUp(page.server, fake, [
		callAnswer("env_notes_put", { environment: "card-demo", text: "keep‮DROP" }),
		"Test reply from the scripted model.",
	]);
	const stage = await w.ready("card-demo", { production: true });
	session = await w.session();
	await w.link((link, ctx) =>
		link.bind({ session, environment: stage, channel: "", agent: "atlas", mode: "allow" }, ctx),
	);
});
after(async () => {
	await page.close(context);
	await w.fake.close();
});

const read = <T>(code: string) => page.browser.evaluate<T>(code);
const wait = (code: string) => page.browser.wait(code);
const restarts = () => w.fake.services.get("billing")!.restarts;
const rest = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Moves the card down by `by` px and presses Approve where it now is, before anyone could have aimed there. */
const moveAndPress = (by: number) =>
	read(`new Promise((done) => {
		document.querySelector("[data-env-approval]").style.marginTop = "${by}px";
		const button = document.querySelector("[data-env-approve]");
		button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
		done(true);
	})`);

describe("the approval card", () => {
	it("marks hidden characters and shows the address and every header", async () => {
		await page.open(`/w/${w.pi}/${session}?app=pi.coding.app`);
		await w.say(session, "Test data: write the config.");
		await wait(`document.querySelector("[data-env-approve]")`);
		const text = await read<string>(`document.querySelector("[data-env-approval]").innerText`);
		assert.ok(text.includes(`${w.fake.url}/api/services/billing/restart`), text);
		assert.match(text, /X-HTTP-Method-Override[\s\S]*DELETE/);
		assert.match(text, /Authorization[\s\S]*Bearer \[redacted\]/);
		assert.match(text, /hidden character/);
		assert.equal(await read(`document.querySelector("[data-env-approval] mark")?.textContent`), "\\u{202E}");
	});

	it("ignores a press on a card that just moved, and takes one once it is still", async () => {
		await rest(1000);
		await moveAndPress(40);
		await wait(`document.querySelector("[data-env-moved]")`);
		await rest(500);
		assert.equal(restarts(), 0);
		await rest(500);
		await page.browser.click("[data-env-approve]");
		await wait(`document.querySelector('[data-env-approve="confirm"]')`);
		await page.browser.click("[data-env-approve]");
		await rest(800);
		assert.equal(restarts(), 0, "one press, or a double click, does not approve in production");
		await page.browser.click("[data-env-approve]");
		await wait(`document.body.innerText.includes("Test reply from the scripted model.")`);
		assert.equal(restarts(), 1);
	});
});
