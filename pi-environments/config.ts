// An environment's settings and what makes them valid. Pure.
import { arr, bool, int, lit, map, obj, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { isLoopbackHost } from "./hosts.ts";

const ModeSchema = union([lit("allow"), lit("ask"), lit("off")]);

export const Config = obj({
	label: str({ max: 40 }),
	colour: str({ max: 20 }),
	production: bool(),
	enabled: bool(),
	baseUrl: str({ max: 500 }),
	/** Exact `host` or `host:port`. Only these are ever called. */
	allowedHosts: arr(str({ max: 260 }), { max: 20 }),
	/** Those of them that may resolve to private addresses (a company's own network). */
	privateHosts: arr(str({ max: 260 }), { max: 20 }),
	source: str({ max: 100 }),
	settings: map(str({ max: 4000 })),
	/** `Name: value with {token}`. */
	header: str({ max: 200 }),
	read: ModeSchema,
	change: ModeSchema,
	timeoutMs: int({ min: 100, max: 120_000 }),
	maxBytes: int({ min: 100, max: 5_000_000 }),
	healthPath: str({ max: 500 }),
});
export type Config = Static<typeof Config>;

export const DEFAULT: Config = {
	label: "",
	colour: "blue",
	production: false,
	enabled: true,
	baseUrl: "",
	allowedHosts: [],
	privateHosts: [],
	source: "fixed",
	settings: {},
	header: "Authorization: Bearer {token}",
	read: "ask",
	change: "ask",
	timeoutMs: 10_000,
	maxBytes: 200_000,
	healthPath: "/health",
};

export const HEADER = /^([A-Za-z0-9-]{1,64}):[ \t]*([\x20-\x7e]*\{token\}[\x20-\x7e]*)$/;

/**
 * Everything that says where a token or a secret goes and how. A change to any of it drops the saved secrets: whoever
 * changes the address must have them to give, so they can't be sent somewhere new.
 */
export const destinations = (config: Config): string =>
	JSON.stringify([
		config.baseUrl,
		[...config.allowedHosts].sort(),
		[...config.privateHosts].sort(),
		config.header,
		config.source,
		Object.entries(config.settings)
			.filter(([, value]) => value !== "")
			.sort(([a], [b]) => (a < b ? -1 : 1)),
	]);

/** What is wrong with `config`, in words; `undefined`: nothing. */
export function problem(config: Config): string | undefined {
	if (config.production && config.change === "allow") return "Production changes can't be set to Allowed.";
	if (!HEADER.test(config.header)) return "The header must be `Name: value` with {token} in it.";
	if (config.baseUrl === "") return undefined; // Not set up yet: nothing can be called.
	let url: URL;
	try {
		url = new URL(config.baseUrl);
	} catch {
		return "The base URL is not an address.";
	}
	if (url.username || url.password || url.search || url.hash) return "The base URL takes no sign-in, query or #.";
	if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopbackHost(url.hostname)))
		return "Use https. http is for this machine only (127.0.0.1 or localhost).";
	if (!config.allowedHosts.includes(url.host)) return `Add ${url.host} to the allowed hosts.`;
	if (config.privateHosts.some((host) => !config.allowedHosts.includes(host)))
		return "A private host must also be an allowed host.";
	return undefined;
}
