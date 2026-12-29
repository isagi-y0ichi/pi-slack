// Pure reading of message text: what of a person's words is a block, where a link goes, and a quote of a message.

import { visible } from "./args.ts";

export type Block = { readonly kind: "words" | "marked"; readonly text: string };

const DELIMITER = /^\s*\|?(\s*:?-{1,}:?\s*\|)+\s*(:?-{1,}:?\s*)?$/;

/** A person's words cut into what stays as typed and the fenced code and tables that are drawn as such. */
export function blocksOf(text: string): Block[] {
	const lines = text.split("\n");
	const blocks: Block[] = [];
	let words: string[] = [];
	const flush = () => {
		const said = words.join("\n").replace(/^\n|\n$/g, "");
		if (said !== "") blocks.push({ kind: "words", text: said });
		words = [];
	};
	for (let at = 0; at < lines.length; ) {
		const line = lines[at]!;
		const fence = /^\s*(```+|~~~+)/.exec(line)?.[1];
		let end = at;
		if (fence !== undefined) {
			end = at + 1;
			while (end < lines.length && !lines[end]!.trim().startsWith(fence)) end += 1;
			end = Math.min(end + 1, lines.length);
		} else if (line.includes("|") && DELIMITER.test(lines[at + 1] ?? "") && (lines[at + 1] ?? "").includes("|")) {
			end = at + 2;
			while (end < lines.length && lines[end]!.includes("|")) end += 1;
		}
		if (end === at) {
			words.push(line);
			at += 1;
			continue;
		}
		flush();
		blocks.push({ kind: "marked", text: lines.slice(at, end).join("\n") });
		at = end;
	}
	flush();
	return blocks;
}

/** The host an address really goes to; `""`: it can't be told. */
export function hostOf(href: string): string {
	try {
		const url = new URL(href);
		return url.protocol === "mailto:" ? (url.pathname.split("@").at(-1) ?? "") : url.host;
	} catch {
		return "";
	}
}

/** The most characters of a message a quote of it keeps. */
export const QUOTE_MAX = 600;

export function quoteOf(author: string, text: string): string {
	const cut = text.length > QUOTE_MAX ? `${text.slice(0, QUOTE_MAX)}…` : text;
	const quoted = cut
		.split("\n")
		.map((line) => `> ${line}`)
		.join("\n");
	return `> ${author} wrote:\n${quoted}\n\n`;
}

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? "";

export type Doing = { readonly act: Act; readonly target: string };
export type Act = "read" | "write" | "edit" | "command" | "terminal" | "service" | "attached" | "delegate" | "tool";

/** What a call is doing, in a few words, from the tool and its arguments: never a command or a file's contents. */
function doing(tool: string, args: Record<string, unknown>): Doing {
	const file = typeof args.path === "string" ? baseName(args.path).slice(0, 60) : "";
	if (tool === "read" || tool === "write" || tool === "edit") return { act: tool, target: file };
	if (tool === "bash") return { act: "command", target: "" };
	if (tool.startsWith("pi__terminals__")) return { act: "terminal", target: "" };
	if (tool.startsWith("env_")) return { act: "service", target: String(args.environment ?? "").slice(0, 60) };
	if (tool === "read_attached_file" || tool === "attached_files") return { act: "attached", target: "" };
	if (tool === "delegate") return { act: "delegate", target: String(args.member ?? "").slice(0, 40) };
	return { act: "tool", target: tool.slice(0, 60) };
}

export function doingOf(tool: string, args: Record<string, unknown>): Doing {
	const { act, target } = doing(tool, args);
	return { act, target: visible(target) };
}

/**
 * Raw tags made words: Pi Roam's Markdown still draws the simple ones (`<b>`, `<del>`, `<br>`), which would let an
 * answer dress its words. Code, fenced or in backticks, stays byte for byte.
 */
export function literalTags(text: string): string {
	const code =
		/((?:^|\n) {0,3}(`{3,}|~{3,})[\s\S]*?(?:\n {0,3}\2[^\n]*(?=\n|$)|$)|(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\3(?!`))/g;
	let out = "";
	let from = 0;
	// Only what the renderer would draw: other markup it already shows as words.
	const drawn = /(\\*)<(?=\/?(?:b|i|em|strong|s|del|kbd|sub|sup|u|mark|small|code|br)(?![a-zA-Z0-9-]))/gi;
	const plain = (part: string) =>
		part.replace(drawn, (all, slashes: string, at: number) => {
			if (slashes.length % 2 === 1) return all;
			// A bare address just before would swallow the backslash.
			const space = /https?:\/\/\S*$/.test(part.slice(0, at)) ? " " : "";
			return `${space}${slashes}\\<`;
		});
	for (const found of text.matchAll(code)) {
		out += plain(text.slice(from, found.index)) + found[0];
		from = found.index + found[0].length;
	}
	return out + plain(text.slice(from));
}
