// The pure parts: rules, URLs and addresses, redaction, sources and the token engine, against a local service.
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { describe, test } from "node:test";
import { type Config, DEFAULT, problem } from "../config.ts";
import { conformance } from "../conformance.ts";
import { type Env, engine } from "../engine.ts";
import { callerHeaders, join, mayReach, Refused, redact, send } from "../net.ts";
import { decide, ruleFor, stricter } from "../rules.ts";
import { expiryOf, fixed, httpSource, type SourceContext, type TokenSource } from "../source.ts";
import { leaks } from "./leaks.ts";

type Handler = (req: IncomingMessage, res: ServerResponse, body: string) => void;

async function serve(t: { after(fn: () => unknown): void }, handler: Handler) {
	const server = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => {
			body += chunk;
		});
		req.on("end", () => handler(req, res, body));
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	t.after(() => {
		server.closeAllConnections();
		server.close();
	});
	const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
	return { host, url: `http://${host}` };
}

const env = (config: Partial<Config>, source: TokenSource, secrets: Record<string, string>): Env => ({
	id: "e1",
	revision: 1,
	config: { ...DEFAULT, ...config },
	source,
	secret: async (name) => secrets[name],
});

describe("rules", () => {
	test("the matrix: the stricter of the environment's rule and the tool's grant", () => {
		const modes = ["allow", "ask", "off"] as const;
		const rank = { allow: 0, ask: 1, off: 2 };
		for (const production of [false, true])
			for (const read of modes)
				for (const change of modes)
					for (const grant of modes) {
						const at = { production, read, change };
						assert.equal(rank[decide(at, "read", grant)], Math.max(rank[read], rank[grant]));
						const floor = production ? Math.max(rank[change], 1) : rank[change];
						assert.equal(rank[decide(at, "change", grant)], Math.max(floor, rank[grant]));
						assert.equal(decide(at, undefined, grant), decide(at, "change", grant), "undeclared is change");
					}
		assert.equal(stricter("allow", "off"), "off");
		assert.equal(ruleFor({ production: true, read: "allow", change: "allow" }, "change"), "ask");
	});

	test("production changes can't be set to Allowed", () => {
		assert.match(problem({ ...DEFAULT, production: true, change: "allow" }) ?? "", /Production/);
		assert.equal(problem({ ...DEFAULT, production: true, change: "ask" }), undefined);
	});
});

describe("where a request may go", () => {
	const base = "https://api.example.test/v1";
	test("a path stays under the base URL", () => {
		assert.equal(join(base, "/services/a", { q: "x&y#z" }).href, `${base}/services/a?q=x%26y%23z`);
		for (const bad of [
			"services",
			"//evil.test/x",
			"/\\evil.test",
			"/a/../../b",
			"/a/./b",
			"/%2e%2e/b",
			"/a%2Fb",
			"/a%5cb",
			"/a%252e",
			"/a?x=1",
			"/a#b",
			"/a b",
			"/a\nb",
			"/a\u0000",
		])
			assert.throws(() => join(base, bad), Refused, bad);
		assert.ok(join(base, "/@evil.test").href.startsWith(`${base}/@`));
		assert.ok(join(base, "/https://evil.test").href.startsWith(`${base}/https:`));
	});

	test("addresses: metadata and link-local never; private and loopback only when the host is", () => {
		const open = { loopback: false, private: false };
		const inner = { loopback: false, private: true };
		for (const address of [
			"169.254.169.254",
			"100.100.100.200",
			"0.0.0.0",
			"224.0.0.1",
			"fe80::1",
			"fd00:ec2::254",
			"::",
			"::ffff:169.254.169.254",
			"64:ff9b::a9fe:a9fe",
			"2002:a9fe:a9fe::1",
			"not-an-address",
		]) {
			assert.equal(mayReach(address, inner), false, address);
			assert.equal(mayReach(address, { loopback: true, private: true }), false, address);
		}
		for (const address of ["10.1.2.3", "172.16.0.1", "192.168.1.1", "fd12::1", "::ffff:10.0.0.1"]) {
			assert.equal(mayReach(address, open), false, address);
			assert.equal(mayReach(address, inner), true, address);
		}
		for (const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) assert.equal(mayReach(address, inner), false);
		assert.equal(mayReach("93.184.216.34", open), true);
	});

	test("an unlisted host, plain http and a name resolving inward are refused", async (t) => {
		const at = await serve(t, (_req, res) => res.end("ok"));
		const port = at.host.split(":")[1];
		const go = (url: string, allowedHosts: string[], privateHosts: string[] = []) =>
			send({
				url: new URL(url),
				method: "GET",
				headers: {},
				allow: { allowedHosts, privateHosts },
				timeoutMs: 2000,
				maxBytes: 100,
			});
		assert.equal((await go(at.url, [at.host])).body, "ok");
		await assert.rejects(go(at.url, ["127.0.0.1"]), /allowed list/);
		await assert.rejects(go("http://10.0.0.1/", ["10.0.0.1"]), /Only https/);
		await assert.rejects(go("https://169.254.169.254/", ["169.254.169.254"], ["169.254.169.254"]), /address/);
		await assert.rejects(go("https://[::ffff:169.254.169.254]/", ["[::ffff:a9fe:a9fe]"]), /address/);
		await assert.rejects(go(`https://2130706433:${port}/`, [`127.0.0.1:${port}`]), /./);
		// `localhost.` is a name, not literally this machine: it resolves to loopback and is refused.
		await assert.rejects(go(`https://localhost.:${port}/`, [`localhost.:${port}`]), /not allowed/);
	});

	test("the caller sets no sign-in, host or cookie header", () => {
		for (const name of ["Authorization", "HOST", "cookie", "Proxy-Authorization", "x-key", "content-length", "a b"])
			assert.throws(() => callerHeaders({ [name]: "v" }, "X-Key"), Refused, name);
		assert.throws(() => callerHeaders({ accept: "a\r\nhost: b" }, "X-Key"), Refused);
		assert.deepEqual(callerHeaders({ accept: "application/json" }, "Authorization"), { accept: "application/json" });
	});

	test("a secret is taken out in each form an answer could carry it", () => {
		const secret = "tok+en/with=odd chars-123456";
		for (const lead of ["", "a", "ab", "Bearer "]) {
			const b64 = Buffer.from(`${lead}${secret}tail`).toString("base64");
			const out = redact(`x ${b64} y`, [secret]);
			assert.ok(out.includes("[redacted]"), `base64 after "${lead}"`);
		}
		for (const form of [secret, encodeURIComponent(secret), Buffer.from(secret).toString("hex")])
			assert.equal(redact(`<${form}>`, [secret]), "<[redacted]>");
	});

	test("path.win32 and Windows names are only ever text", () => {
		for (const bad of ["C:\\Windows", "\\\\server\\share", "/a\\..\\b"])
			assert.throws(() => join(base, bad), Refused);
		assert.equal(join(base, "/CON/aux.txt/C:").href, `${base}/CON/aux.txt/C:`);
		// Nothing here builds a URL with the platform's separators.
		assert.throws(() => join(base, path.win32.join("/a", "b")), Refused);
	});
});

describe("tokens", () => {
	const config = (host: string, extra: Partial<Config> = {}): Partial<Config> => ({
		baseUrl: `http://${host}`,
		allowedHosts: [host],
		...extra,
	});
	const counting = (life: number, clock: () => number, delay = 0) => {
		const source = {
			...fixed,
			got: 0,
			dropped: 0,
			fail: false,
			async get() {
				await new Promise((done) => setTimeout(done, delay));
				if (source.fail) throw new Error("secret-in-a-raw-error");
				source.got += 1;
				return { token: `token-number-${source.got}`, expiresAt: clock() + life };
			},
			invalidate() {
				source.dropped += 1;
			},
		};
		return source;
	};

	test("one fetch at a time, fetched again before expiry, cleared on a new revision", async () => {
		let now = 1_000_000;
		const clock = () => now;
		const source = counting(600_000, clock, 20);
		const run = engine(clock);
		const at = env({}, source, {});
		const all = await Promise.all(Array.from({ length: 20 }, () => run.token(at)));
		assert.equal(new Set(all).size, 1);
		assert.equal(source.got, 1);
		now += 539_000;
		assert.equal(await run.token(at), "token-number-1");
		now += 2000; // Inside the 60 s margin, not yet expired.
		assert.equal(await run.token(at), "token-number-2");
		assert.equal(await run.token({ ...at, revision: 2 }), "token-number-3");
		run.clear();
		assert.equal(run.status("e1").validUntil, 0);
		assert.equal(await run.token(at), "token-number-4");
	});

	test("a token shorter-lived than the margin is used to its half", async () => {
		let now = 1_000_000;
		const source = counting(10_000, () => now);
		const run = engine(() => now);
		const at = env({}, source, {});
		await run.token(at);
		now += 4000;
		await run.token(at);
		assert.equal(source.got, 1);
		now += 2000;
		await run.token(at);
		assert.equal(source.got, 2);
	});

	test("failures back off and say only our own words", async () => {
		let now = 1_000_000;
		const source = counting(600_000, () => now);
		source.fail = true;
		const run = engine(() => now);
		const at = env({}, source, {});
		await assert.rejects(run.token(at), { message: "Can't get a token." });
		source.fail = false;
		await assert.rejects(run.token(at), /Can't get a token/);
		assert.equal(source.got, 0);
		now += 1001;
		assert.equal(await run.token(at), "token-number-1");
		assert.equal(run.status("e1").error, "");
	});

	test("an expiry in any usual form, and one already past by our clock", () => {
		const now = 1_700_000_000_000;
		assert.equal(expiryOf(60, now), now + 60_000);
		assert.equal(expiryOf("60", now), now + 60_000);
		assert.equal(expiryOf(now / 1000 + 60, now), now + 60_000);
		assert.equal(expiryOf(now + 60_000, now), now + 60_000);
		assert.equal(expiryOf(new Date(now + 60_000).toISOString(), now), now + 60_000);
		assert.equal(expiryOf(new Date(now - 3_600_000).toISOString(), now), now + 10_000);
		assert.throws(() => expiryOf("soon", now), /expiry/);
		assert.throws(() => expiryOf({}, now), /expiry/);
	});

	test("on 401 the token is dropped and only a repeatable request is sent again", async (t) => {
		const seen: string[] = [];
		const at = await serve(t, (req, res) => {
			seen.push(`${req.method} ${req.headers.authorization}`);
			res.statusCode = req.headers.authorization === "Bearer token-number-1" ? 401 : 200;
			res.end("{}");
		});
		for (const [method, status, calls] of [
			["GET", 200, 2],
			["POST", 401, 1],
			["DELETE", 401, 1],
			["PUT", 401, 1],
		] as const) {
			seen.length = 0;
			const source = counting(600_000, Date.now);
			const run = engine();
			const answer = await run.request(env(config(at.host), source, {}), { method, path: "/x" });
			assert.equal(answer.status, status, method);
			assert.equal(seen.length, calls, method);
			assert.equal(source.dropped, 1);
			// The refused token is not used again.
			assert.equal((await run.request(env(config(at.host), source, {}), { method, path: "/x" })).status, 200);
		}
	});

	test("a second 401 is answered, not retried again", async (t) => {
		let calls = 0;
		const at = await serve(t, (_req, res) => {
			calls += 1;
			res.statusCode = 401;
			res.end();
		});
		const run = engine();
		const answer = await run.request(env(config(at.host), counting(600_000, Date.now), {}), {
			method: "GET",
			path: "/x",
		});
		assert.equal(answer.status, 401);
		assert.equal(calls, 2);
	});

	test("echoes, redirects, huge and slow answers", async (t) => {
		let elsewhere = 0;
		const other = await serve(t, (_req, res) => {
			elsewhere += 1;
			res.end();
		});
		const at = await serve(t, (req, res) => {
			const auth = req.headers.authorization ?? "";
			if (req.url === "/echo") {
				res.setHeader("x-echo", auth);
				res.setHeader("set-cookie", auth);
				res.end(`${auth} ${Buffer.from(auth).toString("base64")} ${encodeURIComponent(auth)}`);
			} else if (req.url === "/away") res.writeHead(302, { location: `${other.url}/take` }).end();
			else if (req.url === "/huge") res.end("x".repeat(5000));
		});
		const run = engine();
		const secret = "s3cr3t+token/value==";
		const e = env(config(at.host, { maxBytes: 1000, timeoutMs: 200 }), fixed, { token: secret });
		const echo = await run.request(e, { method: "GET", path: "/echo" });
		assert.deepEqual(leaks(JSON.stringify(echo), secret), []);
		assert.match(echo.body, /redacted/);
		assert.equal(echo.headers["set-cookie"], undefined);
		assert.equal((await run.request(e, { method: "GET", path: "/away" })).status, 302);
		assert.equal(elsewhere, 0);
		await assert.rejects(run.request(e, { method: "GET", path: "/huge" }), /size limit/);
		await assert.rejects(run.request(e, { method: "GET", path: "/slow" }), /in time/);
		// A token that can't be a header fails without saying it.
		const broken = env(config(at.host), fixed, { token: "bad\nsecret-value" });
		await assert.rejects(run.request({ ...broken, id: "b" }, { method: "GET", path: "/echo" }), (error: Error) => {
			assert.deepEqual(leaks(`${error.message}${error.stack}`, "secret-value"), []);
			return true;
		});
		const off = env(config(at.host, { enabled: false }), fixed, { token: secret });
		await assert.rejects(run.request({ ...off, revision: 9 }, { method: "GET", path: "/echo" }), /turned off/);
	});

	test("the HTTP source passes conformance, and a revoked secret stops it", async (t) => {
		const at = await serve(t, (req, res) => {
			if (req.headers["x-api-key"] !== "key-1234567" || req.url !== "/token") {
				res.statusCode = 403;
				res.end(`no: ${req.headers["x-api-key"]}`);
				return;
			}
			res.end(JSON.stringify({ data: { token: "short-lived-abc", ttl: 120 } }));
		});
		const context = (key: string): SourceContext => ({
			settings: {
				url: `${at.url}/token`,
				headers: "x-api-key: {secret:key}",
				tokenPointer: "/data/token",
				expiresPointer: "/data/ttl",
			},
			secret: async (name) => (name === "key" ? key : undefined),
			send: (request) =>
				send({
					url: new URL(request.url),
					method: request.method,
					headers: request.headers,
					body: request.body,
					allow: { allowedHosts: [at.host], privateHosts: [] },
					timeoutMs: 2000,
					maxBytes: 1000,
				}),
			now: Date.now,
		});
		const got = await conformance(httpSource, {
			working: () => context("key-1234567"),
			failing: () => context("wrong-key-9999"),
			secrets: ["key-1234567", "wrong-key-9999"],
		});
		assert.equal(got.token, "short-lived-abc");
		await conformance(fixed, {
			working: () => ({ ...context(""), secret: async () => "a-fixed-token" }),
			failing: () => ({ ...context(""), secret: async () => undefined }),
			secrets: ["a-fixed-token"],
		});
		let key: string | undefined = "key-1234567";
		const run = engine();
		const e: Env = {
			...env({ allowedHosts: [at.host], settings: context("").settings as Record<string, string> }, httpSource, {}),
			secret: async () => key,
		};
		await run.token(e);
		key = undefined;
		await assert.rejects(run.token({ ...e, revision: 2 }), /"key" is not saved/);
	});
});
