// A pretend token service and API for development and tests. Loopback only; nothing is real.
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export const SWITCHES = ["old401", "slow", "huge", "redirect", "echo", "badExpiry"] as const;
export type Switch = (typeof SWITCHES)[number];

export async function fakeService({ port = 0, key = "fake-key", life = 120 } = {}) {
	const issued = new Map<string, number>();
	const on = new Set<Switch>();
	const seen: { method: string; path: string; authorization: string }[] = [];
	const services = new Map([
		["billing", { name: "billing", status: "healthy", replicas: 3, restarts: 0 }],
		["search", { name: "search", status: "degraded", replicas: 2, restarts: 1 }],
		["gateway", { name: "gateway", status: "healthy", replicas: 4, restarts: 0 }],
	]);
	const server = createServer((req, res) => {
		const path = new URL(req.url ?? "/", "http://fake").pathname;
		const authorization = req.headers.authorization ?? "";
		const json = (status: number, value: unknown) => {
			res.writeHead(status, { "content-type": "application/json" });
			res.end(JSON.stringify(value));
		};
		let body = "";
		req.on("data", (chunk) => {
			body += chunk;
		});
		req.on("end", () => {
			if (path === "/_switch" && req.method === "POST") {
				const wanted = JSON.parse(body || "{}") as Record<string, boolean>;
				for (const name of SWITCHES) if (name in wanted) wanted[name] ? on.add(name) : on.delete(name);
				return json(200, { on: [...on] });
			}
			if (path === "/token" && req.method === "POST") {
				if (req.headers["x-api-key"] !== key) return json(403, { error: "bad key" });
				const token = `fk_${randomBytes(18).toString("base64url")}`;
				// Each new token rotates out the ones before it.
				if (on.has("old401")) issued.clear();
				issued.set(token, Date.now() + life * 1000);
				return json(200, { access_token: token, expires_in: on.has("badExpiry") ? "soon" : life });
			}
			seen.push({ method: req.method ?? "", path, authorization });
			const token = authorization.replace(/^Bearer /, "");
			if ((issued.get(token) ?? 0) < Date.now()) return json(401, { error: "token not valid" });
			if (on.has("echo")) {
				res.setHeader("x-echo", authorization);
				const encoded = Buffer.from(authorization).toString("base64");
				return json(200, { authorization, encoded, url: encodeURIComponent(token) });
			}
			if (on.has("redirect")) return res.writeHead(302, { location: "http://127.0.0.2:1/take" }).end();
			if (on.has("huge")) return res.end("x".repeat(2_000_000));
			const answer = () => {
				if (path === "/health") return json(200, { ok: true });
				if (path === "/api/services") return json(200, { services: [...services.values()] });
				const [, , , name, action] = path.split("/");
				const found = services.get(name ?? "");
				if (found === undefined) return json(404, { error: "no such service" });
				if (action === "restart" && req.method === "POST") {
					found.restarts += 1;
					found.status = "healthy";
					return json(200, { restarted: found.name, restarts: found.restarts });
				}
				return json(200, found);
			};
			if (on.has("slow")) setTimeout(answer, 30_000).unref();
			else answer();
		});
	});
	await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
	const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
	return {
		host,
		url: `http://${host}`,
		key,
		on,
		seen,
		services,
		/** Every token given out so far. */
		tokens: () => [...issued.keys()],
		revoke: () => issued.clear(),
		close: () => {
			server.closeAllConnections();
			return new Promise<void>((done) => server.close(() => done()));
		},
	};
}
