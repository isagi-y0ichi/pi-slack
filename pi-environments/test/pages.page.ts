// Plain Pi Roam in a real browser, no Pi Slack: an environment's settings page and the approval card in a session.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { callAnswer, type OpenedPage, openPage, owner, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { fakeService } from "../fake/service.ts";
import { pluginCopy } from "./copy.ts";
import { leaks } from "./leaks.ts";
import { setUp, type World } from "./world.ts";

let page: OpenedPage;
let w: World;
let stage = "";
let session = "";

before(async () => {
	const fake = await fakeService({ key: "long-lived-key-7f3a9c21" });
	page = await openPage(
		{
			plugins: [await pluginCopy(), await pluginCopy("demo"), TEST_MODEL_PROVIDER],
			as: (server, ctx) => owner(server, ctx),
			viewport: { width: 1440, height: 900, phone: false },
			colorScheme: "dark",
			ownServer: "seeds its own environment",
		},
		context,
	);
	w = await setUp(page.server, fake, [
		callAnswer("env_services_restart", { environment: "stage-demo", service: "billing" }),
		"Test reply from the scripted model.",
	]);
	stage = await w.ready("stage-demo");
	session = await w.session();
});
after(async () => {
	await page.close(context);
	await w.fake.close();
});

const read = <T>(code: string) => page.browser.evaluate<T>(code);
const wait = (code: string) => page.browser.wait(code);
async function clean() {
	const html = await read<string>(`document.documentElement.outerHTML + JSON.stringify(localStorage)`);
	for (const secret of [w.fake.key, ...w.fake.tokens()]) assert.deepEqual(leaks(html, secret), []);
}

describe("environments without Pi Slack", () => {
	it("has a settings page: secrets write only, a connection test, no token", async () => {
		await page.open(`/w/${w.pi}/t/${stage}`);
		await wait(`document.querySelector('[data-env-settings="stage-demo"]')`);
		await page.browser.click("[data-env-test]");
		await wait(`document.querySelector('[data-env-result="true"]')`);
		assert.match(await read(`document.querySelector("[data-env-secret]").textContent`), /Saved/);
		await clean();
	});

	it("asks in the session with the environment first, and sends only once approved", async () => {
		await w.link((link, ctx) =>
			link.bind({ session, environment: stage, channel: "", agent: "atlas", mode: "allow" }, ctx),
		);
		await page.open(`/w/${w.pi}/${session}?app=pi.coding.app`);
		await w.say(session, "Test data: restart billing.");
		await wait(`document.querySelector("[data-env-approve]")`);
		assert.match(await read(`document.querySelector("[data-env-approval]").innerText`), /^.{0,4}stage-demo/s);
		assert.equal(w.fake.services.get("billing")!.restarts, 0);
		// A card just arrived takes no press for a moment.
		await new Promise((resolve) => setTimeout(resolve, 1000));
		await page.browser.click("[data-env-approve]");
		await wait(`document.body.innerText.includes("Test reply from the scripted model.")`);
		assert.equal(w.fake.services.get("billing")!.restarts, 1);
		await clean();
	});
});
