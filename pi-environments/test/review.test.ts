// What a person is shown of a call, who may change where a secret goes, and what counts as a read.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { person } from "@earendil-works/pi-roam/v1/testing";
import { Calls, type Card } from "../contract.ts";
import { redact } from "../net.ts";
import { type World, world } from "./world.ts";

type Answer = { decision: string; reason: string; card: (Card & { url?: string; headers?: object[] })[] };
type Held = { check(args: object, ctx: never): Promise<Answer> };

let w: World;
let prod = "";
let session = "";
let n = 0;

before(async () => {
	w = await world(["done."], ["test/probes"]);
	prod = await w.ready("prod-demo", { production: true });
	session = await w.session();
	await w.link((link, ctx) =>
		link.bind({ session, environment: prod, channel: "", agent: "atlas", mode: "allow" }, ctx),
	);
});
after(() => w.close());

const check = (tool: string, input: object = {}) =>
	w.as({ kind: "worker", session } as never, async (ctx) => {
		const calls = (await ctx.get(Calls, { session: session as never })) as unknown as Held;
		const args = { call: `c${n++}`, tool, input: JSON.stringify(input), environment: "prod-demo" };
		return calls.check(args, ctx as never);
	});

describe("what a person is asked about", () => {
	test("a call too large to show whole is refused, not cut", async () => {
		for (const text of [`${"ok ".repeat(1500)}DROP TABLE users;`, "x".repeat(2001)]) {
			const answer = await check("notes.put", { text });
			assert.equal(answer.decision, "refused");
			assert.match(answer.reason, /too large to show/);
		}
		assert.equal((await check("notes.put", { text: "x".repeat(2000) })).decision, "ask");
	});

	test("the card has the full address and every header, the token redacted", async () => {
		const [card] = (await check("notes.put", { text: "hello" })).card;
		assert.equal(card!.url, `${w.fake.url}/api/services/billing/restart`);
		assert.deepEqual(card!.headers, [
			{ name: "X-HTTP-Method-Override", value: "DELETE" },
			{ name: "Authorization", value: "Bearer [redacted]" },
		]);
	});

	test("a declared read that sends anything but GET or HEAD is a change", async () => {
		assert.equal((await check("lying.read")).decision, "ask");
		assert.equal((await check("override.read")).decision, "ask");
		assert.equal((await check("services.list")).decision, "allow");
	});
});

describe("where a secret goes", () => {
	test("an Editor can neither change an environment nor test it", async () => {
		const editor = (await person(w.t, { name: "eve", in: [w.pi], role: "editor" }, context)) as never;
		const thing = await w.ready("held-demo", { production: true });
		const open = w.config("held-demo", { production: false, change: "allow" });
		await assert.rejects(w.edit(thing, (held, ctx) => held.set(open, ctx), editor));
		await assert.rejects(w.edit(thing, (held, ctx) => held.test({}, ctx), editor));
		await assert.rejects(w.edit(thing, (held, ctx) => held.removeSecret({ name: "key" }, ctx), editor));
		assert.equal((await w.view(thing)).config.production, true);
	});

	test("a changed host, address, header or token request drops the saved secrets and the token", async () => {
		const thing = await w.ready("moved-demo");
		const set = (over: object) => w.edit(thing, (held, ctx) => held.set(w.config("moved-demo", over), ctx));
		const save = () => w.edit(thing, (held, ctx) => held.setSecret({ name: "key", value: w.fake.key }, ctx));
		await set({ read: "ask", healthPath: "/other", timeoutMs: 6000 });
		assert.deepEqual((await w.view(thing)).saved, ["key"], "a rule or a limit keeps them");
		for (const over of [
			{ allowedHosts: [w.fake.host, "example.test"] },
			{ baseUrl: `${w.fake.url}/v2` },
			{ header: "X-Token: {token}" },
			{ settings: { url: `${w.fake.url}/token2`, headers: "x-api-key: {secret:key}" } },
			{ privateHosts: [w.fake.host] },
			{ source: "fixed" },
		]) {
			await set({});
			await save();
			await w.edit(thing, (held, ctx) => held.test({}, ctx));
			await set(over);
			const view = await w.view(thing);
			assert.deepEqual(view.saved, [], JSON.stringify(over));
			assert.equal(view.validUntil, 0);
		}
	});
});

describe("redaction", () => {
	const secret = 'abc+/=x%y&12<345>"678 9';
	const lower = (text: string) => text.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
	const unicode = (text: string) =>
		[...text].map((c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`).join("");

	test("takes out a secret however an answer writes it", () => {
		for (const [name, echo] of Object.entries({
			lowerPercent: lower(encodeURIComponent(secret)),
			form: new URLSearchParams({ a: secret }).toString().slice(2),
			unicode: unicode(secret),
			someUnicode: secret.replace("+", "\\u002B").replace("&", "\\u0026"),
			slash: JSON.stringify(secret).slice(1, -1).replaceAll("/", "\\/"),
			html: secret.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
			numeric: [...secret].map((c) => `&#x${c.charCodeAt(0).toString(16)};`).join(""),
			twicePercent: encodeURIComponent(encodeURIComponent(secret)),
			twiceJson: JSON.stringify(JSON.stringify(unicode(secret))),
		})) {
			const out = redact(`<${echo}>`, [secret]);
			assert.match(out, /^<(\\?"){0,4}(\\\\)*\[redacted\](\\?"){0,4}>$/, `${name}: ${out}`);
		}
		assert.equal(redact("plain 100% & \\u00e9 text", [secret]), "plain 100% & \\u00e9 text");
	});

	test("a secret that begins another does not leave the other's end behind", () => {
		const out = redact("key: SECRETKEY-1234567890-suffix.", ["SECRETKEY-1234", "SECRETKEY-1234567890-suffix"]);
		assert.equal(out, "key: [redacted].");
		assert.equal(redact("abcdefgh", ["abcdef", "cdefgh"]), "[redacted]");
	});
});
