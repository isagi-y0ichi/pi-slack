// The only way out: an allowed host, a checked address, a bounded answer, no redirects followed, and the secrets
// taken out of whatever comes back.
import { lookup } from "node:dns";
import { request as http } from "node:http";
import { request as https } from "node:https";
import { BlockList, isIP } from "node:net";
import { isLoopbackHost } from "./hosts.ts";

export class Refused extends Error {}

const never = new BlockList();
const inner = new BlockList();
const loop = new BlockList();
for (const [ip, bits] of [
	["0.0.0.0", 8],
	["169.254.0.0", 16],
	["224.0.0.0", 4],
	["240.0.0.0", 4],
] as const)
	never.addSubnet(ip, bits);
// Cloud metadata services outside link-local.
never.addAddress("100.100.100.200");
never.addAddress("fd00:ec2::254", "ipv6");
never.addSubnet("fe80::", 10, "ipv6");
never.addSubnet("ff00::", 8, "ipv6");
never.addAddress("::", "ipv6");
for (const [ip, bits] of [
	["10.0.0.0", 8],
	["172.16.0.0", 12],
	["192.168.0.0", 16],
	["100.64.0.0", 10],
] as const)
	inner.addSubnet(ip, bits);
inner.addSubnet("fc00::", 7, "ipv6");
loop.addSubnet("127.0.0.0", 8);
loop.addAddress("::1", "ipv6");

/** Whether `address` may be connected to; `kind`: what the host's own settings let it be. */
export function mayReach(address: string, kind: { readonly loopback: boolean; readonly private: boolean }): boolean {
	const family = isIP(address);
	if (family === 0) return false;
	const type = family === 6 ? "ipv6" : "ipv4";
	// BlockList reads ::ffff:a.b.c.d against the IPv4 rules; other forms that embed IPv4 are refused outright.
	if (family === 6 && /^(64:ff9b:|2002:|::(?!ffff:|1$)[0-9a-f])/i.test(address)) return false;
	if (never.check(address, type)) return false;
	if (loop.check(address, type)) return kind.loopback;
	if (inner.check(address, type)) return kind.private;
	return !kind.loopback;
}

export type Allow = { readonly allowedHosts: readonly string[]; readonly privateHosts: readonly string[] };

/** The URL of `path` under `base`, or a refusal. `path` is a path only: no address, query, `..` or escapes of them. */
export function join(base: string, path: string, query: Readonly<Record<string, string>> = {}): URL {
	const bad = () => new Refused("The path is not allowed.");
	if (!path.startsWith("/") || path.startsWith("//") || path.length > 2000) throw bad();
	// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
	if (/[\\?#\u0000-\u0020\u007f]|%(2e|2f|5c|00|25)/i.test(path)) throw bad();
	if (path.split("/").some((part) => part === "." || part === "..")) throw bad();
	const root = new URL(base);
	const prefix = root.pathname.replace(/\/+$/, "");
	const url = new URL(root.origin + prefix + path);
	if (url.origin !== root.origin || !url.pathname.startsWith(`${prefix}/`) || url.username || url.password)
		throw bad();
	for (const [name, value] of Object.entries(query)) url.searchParams.append(name, value);
	return url;
}

const OWN =
	/^(authorization|host|cookie|proxy-.*|content-length|transfer-encoding|connection|upgrade|te|trailer|expect)$/i;

/** The caller's headers, refused when they would sign in, name a host or carry cookies. */
export function callerHeaders(headers: Readonly<Record<string, string>>, tokenHeader: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [name, value] of Object.entries(headers)) {
		if (OWN.test(name) || name.toLowerCase() === tokenHeader.toLowerCase() || !/^[A-Za-z0-9-]+$/.test(name))
			throw new Refused(`The header ${name.slice(0, 40)} can't be set.`);
		if (!/^[\x20-\x7e]*$/.test(value)) throw new Refused("A header value has characters a header can't hold.");
		out[name] = value;
	}
	return out;
}

/** Every form of `secret` a response might echo. */
function forms(secret: string): string[] {
	const bytes = Buffer.from(secret);
	const found = [secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1), bytes.toString("hex")];
	found.push(bytes.toString("hex").toUpperCase());
	// Base64 of something holding the secret differs with where it starts: the steady middle of each of the three.
	for (const offset of [0, 1, 2]) {
		const all = Buffer.concat([Buffer.alloc(offset), bytes])
			.toString("base64")
			.replace(/=+$/, "");
		const middle = all.slice(Math.ceil((offset * 4) / 3), Math.floor(((offset + bytes.length) * 4) / 3));
		if (middle.length >= 8) found.push(middle, middle.replaceAll("+", "-").replaceAll("/", "_"));
	}
	return found.filter((each) => each.length >= 4);
}

export const REDACTED = "[redacted]";

/** A text and, for each of its characters, where in the answer it was written. */
type Read = { readonly text: string; readonly from: readonly number[]; readonly to: readonly number[] };

const ESCAPE =
	/((?:%[0-9a-f]{2})+)|\\u([0-9a-f]{4})|\\(["\\/])|\\([bfnrt])|&(?:(amp|lt|gt|quot|apos)|#x([0-9a-f]{1,6})|#([0-9]{1,7}));/gi;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const CONTROL: Record<string, string> = { b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
/** How often an answer is read again: text escaped twice or more, as JSON inside JSON is. */
const LAYERS = 5;

/** The characters of a run of %XX, each with how many of them spell it. */
function bytes(run: string): { char: string; wrote: number }[] {
	const all = run
		.split("%")
		.slice(1)
		.map((hex) => Number.parseInt(hex, 16));
	const out: { char: string; wrote: number }[] = [];
	for (let at = 0; at < all.length; ) {
		const lead = all[at]!;
		let size = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
		let char = Buffer.from(all.slice(at, at + size)).toString("utf8");
		// Not UTF-8: the byte alone, so what follows still reads.
		if (char.includes("\ufffd")) {
			size = 1;
			char = String.fromCharCode(lead);
		}
		out.push({ char, wrote: size * 3 });
		at += size;
	}
	return out;
}

/** `read` with one layer of escapes undone; `undefined`: it has none. */
function unescaped(read: Read): Read | undefined {
	let text = "";
	const from: number[] = [];
	const to: number[] = [];
	let last = 0;
	/** `char` as written at `start` up to `end` of the text read. */
	const put = (char: string, start: number, end: number) => {
		text += char;
		for (let i = 0; i < char.length; i++) {
			from.push(read.from[start]!);
			to.push(read.to[end - 1]!);
		}
	};
	const plain = (end: number) => {
		for (let i = last; i < end; i++) put(read.text[i]!, i, i + 1);
	};
	for (const match of read.text.matchAll(ESCAPE)) {
		const [all, run, unit, mark, control, named, hex, decimal] = match;
		plain(match.index);
		last = match.index + all.length;
		if (run !== undefined) {
			let at = match.index;
			for (const { char, wrote } of bytes(run)) {
				put(char, at, at + wrote);
				at += wrote;
			}
			continue;
		}
		const code = hex !== undefined ? Number.parseInt(hex, 16) : Number(decimal);
		const char =
			unit !== undefined
				? String.fromCharCode(Number.parseInt(unit, 16))
				: (mark ??
					(control !== undefined
						? CONTROL[control.toLowerCase()]
						: named !== undefined
							? NAMED[named.toLowerCase()]
							: code <= 0x10ffff
								? String.fromCodePoint(code)
								: all));
		put(char!, match.index, last);
	}
	if (last === 0) return undefined;
	plain(read.text.length);
	return { text, from, to };
}

/**
 * `text` without any of `secrets`, however it is written there. Every place of every secret is found before any is
 * taken out, so a secret that begins or overlaps another leaves nothing of the longer one behind.
 */
export function redact(text: string, secrets: readonly string[]): string {
	const wanted = new Set<string>();
	for (const secret of secrets)
		if (secret !== "")
			for (const form of forms(secret)) {
				wanted.add(form);
				// A form post writes a space as +.
				wanted.add(form.replaceAll(" ", "+"));
			}
	if (wanted.size === 0 || text === "") return text;
	const at = Array.from({ length: text.length }, (_, i) => i);
	let read: Read | undefined = { text, from: at, to: at.map((i) => i + 1) };
	const found: [number, number][] = [];
	for (let layer = 0; read !== undefined && layer <= LAYERS; layer++) {
		for (const form of wanted)
			for (let i = read.text.indexOf(form); i !== -1; i = read.text.indexOf(form, i + 1))
				found.push([read.from[i]!, read.to[i + form.length - 1]!]);
		read = layer < LAYERS ? unescaped(read) : undefined;
	}
	found.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
	let out = "";
	let done = 0;
	for (let i = 0; i < found.length; ) {
		const [start] = found[i]!;
		let [, end] = found[i]!;
		for (i++; i < found.length && found[i]![0] < end; i++) end = Math.max(end, found[i]![1]);
		out += text.slice(done, start) + REDACTED;
		done = end;
	}
	return out + text.slice(done);
}

export type Sent = { readonly status: number; readonly headers: Record<string, string>; readonly body: string };

export type Send = {
	readonly url: URL;
	readonly method: string;
	readonly headers: Readonly<Record<string, string>>;
	readonly body?: string | undefined;
	readonly allow: Allow;
	readonly timeoutMs: number;
	readonly maxBytes: number;
};

/** Sends one request. A redirect is answered as it came, never followed. Failures name no address or secret. */
export async function send({ url, method, headers, body, allow, timeoutMs, maxBytes }: Send): Promise<Sent> {
	if (!allow.allowedHosts.includes(url.host)) throw new Refused("That host is not on the environment's allowed list.");
	const host = url.hostname.replace(/^\[|\]$/g, "");
	const loopback = isLoopbackHost(url.hostname);
	if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) throw new Refused("Only https is used.");
	const kind = { loopback, private: allow.privateHosts.includes(url.host) };
	if (isIP(host) !== 0 && !mayReach(host, kind)) throw new Refused("That address is not allowed.");
	return new Promise((resolve, reject) => {
		const fail = (message: string) => {
			reject(new Refused(message));
			call.destroy();
		};
		const call = (url.protocol === "https:" ? https : http)(url, {
			method,
			headers: { ...headers, ...(body === undefined ? {} : { "content-length": Buffer.byteLength(body) }) },
			agent: false,
			// The address checked is the address connected to: a name can't change its mind in between.
			lookup: (name, options, done) =>
				lookup(name, { ...options, all: true }, (error, found) => {
					const list = error === null ? (found as { address: string; family: number }[]) : [];
					if (error !== null || list.length === 0 || !list.every((each) => mayReach(each.address, kind)))
						return done(Object.assign(new Error("refused"), { code: "EREFUSED" }), "", 4);
					if ((options as { all?: boolean }).all) return done(null, list as never);
					done(null, list[0]!.address, list[0]!.family);
				}),
		});
		const timer = setTimeout(() => fail("The service did not answer in time."), timeoutMs);
		call.on("close", () => clearTimeout(timer));
		call.on("error", (error: NodeJS.ErrnoException) =>
			reject(
				new Refused(
					error.code === "EREFUSED"
						? "That host's address is not allowed."
						: `The service can't be reached (${error.code ?? "error"}).`,
				),
			),
		);
		call.on("response", (answer) => {
			const chunks: Buffer[] = [];
			let size = 0;
			answer.on("data", (chunk: Buffer) => {
				size += chunk.length;
				// Refused whole: a cut answer could end in part of a secret.
				if (size > maxBytes) fail("The answer is over the size limit.");
				else chunks.push(chunk);
			});
			answer.on("error", () => fail("The answer was cut off."));
			answer.on("end", () => {
				const kept: Record<string, string> = {};
				for (const [name, value] of Object.entries(answer.headers))
					if (!/^(set-cookie|authorization|www-authenticate|proxy-.*)$/.test(name)) kept[name] = String(value);
				resolve({ status: answer.statusCode ?? 0, headers: kept, body: Buffer.concat(chunks).toString("utf8") });
			});
		});
		call.end(body);
	});
}
