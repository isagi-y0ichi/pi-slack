// The rules with no server: the search language, mentions, grants, avatars and instructions.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeCall, marked, visible } from "../args.ts";
import { avatarCells } from "../avatar.ts";
import { chipOf, queryOf, tokensOf } from "../chips.ts";
import { byDay, dayLabel } from "../days.ts";
import { refusal } from "../gate.ts";
import { defaultRules, granted, isTool, type Rule, type Who } from "../grants.ts";
import { instructionsOf } from "../instructions.ts";
import { sends } from "../keys.ts";
import { cellOf, toggled } from "../matrix-model.ts";
import { mentionedHandles } from "../mentions.ts";
import { changesOf } from "../presets.ts";
import { dayOf, EXAMPLES, matches, parseQuery, type Searched } from "../search-query.ts";
import { blocksOf, doingOf, hostOf, literalTags } from "../text.ts";
import { elapsedOf, followed, stateOf, tree } from "../work-model.ts";

const item: Searched = {
	text: "Deploy failed, see https://ci.example/1 and `retry()`",
	channel: "ops",
	author: { kind: "person", name: "Ann", person: "p1" },
	threads: ["atlas"],
	day: "2026-03-10",
};
const finds = (query: string, over: Partial<Searched> = {}, today = "2026-03-11") => {
	const parsed = parseQuery(query, today);
	assert.equal(parsed.error, null, query);
	return matches(parsed.terms, { ...item, ...over }, "p1");
};

describe("search language", () => {
	it("matches every modifier", () => {
		for (const query of [
			"deploy",
			'"failed, see"',
			"from:me",
			"from:@ann",
			"in:#ops",
			"in:@atlas",
			"before:2026-03-11",
			"after:2026-03-09",
			"on:2026-03-10",
			"on:yesterday",
			"before:today",
			"has:link",
			"has:thread",
			"has:code",
			"https://ci.example/1",
		])
			assert.equal(finds(query), true, query);
		assert.equal(finds("is:thread"), false);
		assert.equal(finds("is:thread", { author: { kind: "agent", name: "atlas" } }), true);
		assert.equal(finds("in:me"), false);
		assert.equal(finds("in:me", { self: true, channel: "" }), true);
	});

	it("negates any term and takes them together", () => {
		for (const query of ["-deploy", "-from:me", "-in:#ops", "-has:link", "-on:2026-03-10", '-"deploy failed"'])
			assert.equal(finds(query), false, query);
		assert.equal(finds("-is:thread -in:#general from:me has:code"), true);
		assert.equal(finds("deploy in:#general"), false);
	});

	it("says what is wrong instead of ignoring it", () => {
		for (const [query, code] of [
			["form:me", "modifier"],
			["on:2026-02-30", "date"],
			["before:soon", "date"],
			["has:cheese", "value"],
			["from:ann", "value"],
			["in:ops", "value"],
			["is:open", "value"],
			['"unfinished', "quote"],
			["from:", "empty"],
		] as const)
			assert.equal(parseQuery(query, "2026-03-11").error?.code, code, query);
	});

	it("reads days in the viewer's time zone", () => {
		const at = Date.parse("2026-03-10T20:00:00Z");
		assert.equal(dayOf(at, "Asia/Kolkata"), "2026-03-11");
		assert.equal(dayOf(at, "America/New_York"), "2026-03-10");
		assert.equal(dayOf(at, "no/such"), "2026-03-10");
	});
});

it("finds mentions in prose only", () => {
	assert.deepEqual(mentionedHandles("@atlas and (@log-hunter), @atlas again. @admin?"), [
		"atlas",
		"log-hunter",
		"admin",
	]);
	for (const text of ["`@atlas`", "```\n@atlas\n```", "``` @atlas", "a@atlas.com", "mail me at x.y@atlas", "@Atlas"])
		assert.deepEqual(mentionedHandles(text), [], text);
});

it("grants by level: everyone, a channel's members, its admin, one agent", () => {
	const rules: Record<string, readonly Rule[]> = {
		global: [{ level: "global" }],
		channel: [{ level: "channel", channel: "a" }],
		admin: [{ level: "admin", channel: "a" }],
		agent: [{ level: "agent", member: "m" }],
		nobody: [],
	};
	const who = (channel: string | null, isAdmin = false, member = "m"): Who => ({
		channel,
		member,
		isAdmin,
		isMember: channel !== null,
	});
	const got = (one: Who) => Object.keys(rules).filter((key) => granted(rules[key]!, one) !== null);
	assert.deepEqual(got(who("a", true)), ["global", "channel", "admin", "agent"]);
	assert.deepEqual(got(who("a")), ["global", "channel", "agent"]);
	assert.deepEqual(got(who("b", true, "n")), ["global"]);
	assert.deepEqual(got(who(null)), ["global", "agent"]);
	// A removed member keeps nothing of the channel's.
	assert.deepEqual(got({ channel: "a", member: "m", isMember: false, isAdmin: false }), ["global", "agent"]);
	assert.equal(granted(defaultRules("pi.agent-to-agent.messages", "pi", "pi"), who("a")), null);
	assert.equal(granted(defaultRules("pi.docs.tools", "pi", "pi"), who("a")), "global");
	// What runs programs, changes Pi or reaches services is never given unasked, wherever it lives.
	for (const kind of [
		"pi.tools.coding",
		"pi.terminals.tools",
		"pi.control.tools",
		"pi.ports.forwards",
		"pi.mcp.server",
		"pi.mcp.files",
	])
		for (const home of ["pi", "a"]) assert.equal(granted(defaultRules(kind, home, "pi"), who("a")), null, kind);
	assert.equal(isTool({ kind: "pi.mcp.server", implements: "pi.mcp.server" }), true);
	assert.equal(isTool({ kind: "x.log", implements: "x.log" }), false);
});

it("draws a symmetric face of its own for each handle", () => {
	const handles = ["atlas", "reviewer", "log-hunter", "deploy-ops", "scribe"];
	const faces = handles.map((handle) => JSON.stringify(avatarCells(handle)));
	assert.equal(new Set(faces).size, handles.length);
	for (const handle of handles) {
		const cells = avatarCells(handle);
		const key = new Set(cells.map(({ x, y, colour }) => `${x},${y},${colour}`));
		for (const { x, y, colour } of cells) assert.ok(key.has(`${4 - x},${y},${colour}`));
	}
});

it("tells an agent its role, skills and files, and the admin its members", () => {
	const reviewer = {
		handle: "reviewer",
		role: "Reviews",
		instructions: "Be brief.",
		skills: ["review"],
		files: ["a.md"],
	};
	for (const part of ["@reviewer", "Reviews", "Be brief.", "- review", "- a.md"])
		assert.ok(instructionsOf(reviewer).includes(part), part);
	const atlas = { handle: "atlas", role: "", instructions: "", skills: [], files: [] };
	assert.ok(instructionsOf(atlas, [reviewer]).includes("@reviewer: Reviews (skills: review)"));
});

it("keeps fifty faces apart", () => {
	const handles = ["atlas", "reviewer", "log-hunter", "deploy-ops", "scribe"].concat(
		Array.from({ length: 45 }, (_, i) => `${["bot", "agent", "ops", "qa", "dev"][i % 5]}-${i}`),
	);
	const faces = handles.map((handle) => {
		const grid = Array<number>(25).fill(0);
		for (const { x, y, colour } of avatarCells(handle)) grid[y * 5 + x] = colour;
		return grid;
	});
	for (const [i, face] of faces.entries())
		for (const [j, other] of faces.slice(0, i).entries()) {
			const apart = face.filter((colour, at) => colour !== other[at]).length;
			assert.ok(apart >= 4, `${handles[i]} and ${handles[j]} differ in ${apart} cells`);
		}
});

describe("days, chips and the grid", () => {
	const at = (iso: string, name = "Ann") => ({ at: Date.parse(iso), author: { kind: "person", name } });

	it("splits days in the reader's zone and groups five minutes of one author", () => {
		const rows = [at("2026-03-10T18:27:00Z"), at("2026-03-10T18:28:00Z"), at("2026-03-10T18:31:00Z")];
		assert.deepEqual(
			byDay(rows, "UTC").map((day) => day.rows.map((each) => each.head)),
			[[true, false, false]],
		);
		assert.deepEqual(
			byDay(rows, "Asia/Kolkata").map((day) => [day.day, day.rows.map((each) => each.head)]),
			[
				["2026-03-10", [true, false]],
				["2026-03-11", [true]],
			],
		);
		const words = { today: "Today", yesterday: "Yesterday" };
		const now = Date.parse("2026-03-11T12:00:00Z");
		const label = (day: string) => dayLabel(day, now, "UTC", words, "en-GB");
		assert.equal(label("2026-03-11"), "Today");
		assert.equal(label("2026-03-10"), "Yesterday");
		assert.doesNotMatch(label("2026-03-02"), /2026/);
		assert.match(label("2025-12-29"), /2025/);
	});

	it("keeps the query through its tokens and marks what is wrong", () => {
		const query = 'from:me -in:#ops "two words" plain on:nope';
		assert.equal(queryOf(tokensOf(query)), query);
		assert.deepEqual(
			tokensOf(query).map((token) => chipOf(token, "2026-03-11").kind),
			["chip", "chip", "chip", "text", "error"],
		);
	});

	const scope = { id: "c", name: "ops", members: ["a"], admin: "a" };
	const atlas = { kind: "agent", member: "a", handle: "atlas" } as const;
	const own: Rule = { level: "agent", member: "a" };

	it("shows a wider grant as inherited and writes only the pressed cell", () => {
		const rules: Rule[] = [{ level: "admin", channel: "c" }];
		assert.equal(cellOf(rules, [], atlas, scope, null).from, "admin");
		assert.equal(toggled(rules, [], atlas, scope, null, false), null);
		assert.deepEqual(toggled(rules, [], { kind: "everyone" }, scope, null, false)?.rules, [
			...rules,
			{ level: "global" },
		]);
		assert.deepEqual(toggled(rules, [], { kind: "admin" }, scope, null, false)?.rules, []);
	});

	it("lets the most specific grant win, both ways, and cycles off, ask first, allowed", () => {
		const wide: Rule = { level: "channel", channel: "c" };
		assert.equal(cellOf([wide, own], [wide], atlas, scope, null).mode, "allow");
		assert.equal(cellOf([wide, own], [own], atlas, scope, null).mode, "ask");
		assert.equal(cellOf([wide], [wide], atlas, scope, null).mode, "ask");
		// An ask with no grant of its own says nothing.
		assert.equal(cellOf([], [own], atlas, scope, null).mode, "off");
		assert.equal(cellOf([{ level: "global" }, wide], [{ level: "global" }], atlas, scope, null).mode, "allow");

		const first = toggled([], [], atlas, scope, null, true)!;
		assert.deepEqual(first, { rules: [own], asks: [own] });
		const second = toggled(first.rules, first.asks, atlas, scope, null, true)!;
		assert.deepEqual(second, { rules: [own], asks: [] });
		assert.deepEqual(toggled(second.rules, second.asks, atlas, scope, null, true), { rules: [], asks: [] });
		const over = toggled([wide], [wide], atlas, scope, null, true)!;
		assert.equal(cellOf(over.rules, over.asks, atlas, scope, null).mode, "allow");
		assert.deepEqual(toggled(over.rules, over.asks, atlas, scope, null, true), { rules: [wide], asks: [wide] });
	});

	it("says what a preset changes: the agent's own grants only", () => {
		const tool = (name: string, kind: string, rules: Rule[] = []) => ({
			thing: name,
			name,
			kind,
			local: null,
			rules,
			asks: [],
		});
		const tools = [
			tool("Coding", "pi.tools.coding"),
			tool("Terminal", "pi.terminals.tools", [own]),
			tool("Subagents", "pi.subagents.tools", [{ level: "global" }]),
			tool("Docs", "pi.docs.tools"),
		];
		const said = (preset: "readOnly" | "reviewer" | "full") =>
			changesOf(preset, tools, "a", null).map((each) => `${each.name}:${each.from}>${each.to}`);
		assert.deepEqual(said("full"), ["Coding:off>allow"]);
		assert.deepEqual(said("reviewer"), ["Coding:off>ask", "Terminal:allow>off"]);
		assert.deepEqual(said("readOnly"), ["Terminal:allow>off"]);
	});

	it("shows hidden characters of a call, and sends on Enter only with a keyboard", () => {
		assert.equal(visible("ls\u200b \u202egnp\u00a0\n\tx"), "ls\\u{200B} \\u{202E}gnp\\u{00A0}\n\\u{0009}x");
		const key = (shiftKey: boolean, isComposing = false) => ({
			key: "Enter",
			shiftKey,
			nativeEvent: { isComposing },
		});
		assert.equal(sends(key(false), false), true);
		assert.equal(sends(key(true), false), false);
		assert.equal(sends(key(false), true), false);
		assert.equal(sends(key(false, true), false), false);
	});

	it("reads a run's state and nests a delegated run under its own", () => {
		const seen = { working: false, run: "idle", mark: "none" };
		assert.equal(stateOf(seen, true), "approval");
		assert.equal(stateOf({ ...seen, working: true }, false), "working");
		assert.equal(stateOf({ ...seen, run: "failed" }, false), "stuck");
		assert.equal(stateOf({ ...seen, run: "stopped" }, false), "stopped");
		assert.equal(stateOf(seen, false), "done");
		const run = (session: string, parent: string, started: number) => ({ run: { session, parent, started } });
		assert.deepEqual(
			tree([run("kid", "boss", 2), run("boss", "", 1), run("other", "gone", 3)]).map((e) => [
				e.row.run.session,
				e.nested,
			]),
			[
				["other", false],
				["boss", false],
				["kid", true],
			],
		);
		assert.equal(elapsedOf(125_000), "2m 5s");
	});
});

describe("a call's card", () => {
	const names = (tool: string, args: unknown) =>
		describeCall(tool, JSON.stringify(args)).parts.map((part) => (part.kind === "change" ? "change" : part.name));
	it("leaves no argument out, known or not", () => {
		assert.deepEqual(names("bash", { command: "ls", timeout: 3, sudo: true }), ["timeout", "sudo", ""]);
		assert.deepEqual(names("write", { path: "a", content: "x" }), ["path", "content"]);
		assert.deepEqual(names("edit", { path: "a", edits: [{ oldText: "a", newText: "b" }] }), ["path", "change"]);
		// More than the two texts: the whole of it is shown.
		assert.deepEqual(names("edit", { path: "a", edits: [{ oldText: "a", newText: "b", all: true }] }), [
			"path",
			"edits",
		]);
		assert.deepEqual(names("edit", { path: "a", edits: [] }), ["path", "edits"]);
		assert.deepEqual(names("pi__terminals__tools__send", { window: "w", keys: ["ls", "Enter"] }), ["window", "keys"]);
		assert.equal(describeCall("bash", "not json").parts.length, 1);
	});
	it("counts and marks hidden characters in values and names, but not tabs or line ends", () => {
		assert.equal(describeCall("bash", JSON.stringify({ command: "a\u200bb\u202ec\n\td", "x\u200b": 1 })).hidden, 3);
		assert.deepEqual(marked("a\u200bb"), [
			{ text: "a", hidden: false },
			{ text: "\\u{200B}", hidden: true },
			{ text: "b", hidden: false },
		]);
	});
});

describe("the threads the Work tab follows", () => {
	it("are every running one and the newest of today's, never the whole past", () => {
		const of = (run: string, answeredAt: number, mark = "idle") => ({
			working: run === "busy",
			run,
			mark,
			answeredAt,
		});
		const past = Array.from({ length: 500 }, (_, at) => [`b${String(at).padStart(4, "0")}`, of("", 5)] as const);
		const today = Array.from({ length: 5 }, (_, at) => [`c${at}`, of("", 200)] as const);
		const all = new Map([["a-old-running", of("busy", 1)], ["a-old-failed", of("", 1, "failed")], ...past, ...today]);
		assert.deepEqual(followed(all, 100), ["a-old-failed", "a-old-running", "c0", "c1", "c2", "c3", "c4"]);
		assert.deepEqual(followed(all, 100, 2), ["a-old-running", "c3", "c4"]);
	});
});

it("a person's words keep their shape; only fences and tables are drawn", () => {
	assert.deepEqual(blocksOf("# x\n* y * <b>"), [{ kind: "words", text: "# x\n* y * <b>" }]);
	assert.deepEqual(
		blocksOf("a\n```\n| x |\n```\nb | c").map((each) => each.kind),
		["words", "marked", "words"],
	);
	assert.deepEqual(
		blocksOf("| a | b |\n|---|---|\n| 1 | 2 |").map((each) => each.kind),
		["marked"],
	);
});

it("a link's host is where it really goes, and progress names no arguments", () => {
	assert.equal(hostOf("https://good.example@evil.example/x"), "evil.example");
	assert.deepEqual(doingOf("read", { path: "C:\\logs\\consumer.log" }), { act: "read", target: "consumer.log" });
	assert.deepEqual(doingOf("bash", { command: "cat secret" }), { act: "command", target: "" });
	assert.equal(refusal(""), "A person did not approve this call. Do not try it again unchanged, or another way.");
	assert.ok(refusal('no "prod"').includes('Their words: "no \\"prod\\""'));
});

it("every example on the Help page is a search", () => {
	for (const example of Object.values(EXAMPLES)) assert.equal(parseQuery(example, "2026-02-01").error, null, example);
});

it("a raw tag in an answer is words, and code keeps its bytes", () => {
	assert.equal(literalTags("a <b>bold</b><br/>"), "a \\<b>bold\\</b>\\<br/>");
	assert.equal(literalTags("https://a.test/x</b>"), "https://a.test/x \\</b>");
	assert.equal(literalTags('<iframe src="x"></iframe> <body>'), '<iframe src="x"></iframe> <body>');
	for (const same of [
		"`<b>` and ``a ` <i>``",
		"```html\n<b>x</b>\n```",
		"~~~\n<b>\n~~~",
		"1 < 2, <https://a.test/x>",
		"\\<b>",
	])
		assert.equal(literalTags(same), same);
	assert.equal(literalTags("a ` alone\n\n<b>x ` y"), "a ` alone\n\n\\<b>x ` y");
});
