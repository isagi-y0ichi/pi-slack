#!/usr/bin/env node
// Writes the repository this project is published as: pi-slack and pi-environments side by side, and the CI workflow.
//   node scripts/make-repo.mjs <new folder>
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(fileURLToPath(new URL("..", import.meta.url)));
const [given] = process.argv.slice(2);
if (given === undefined) throw new Error("usage: make-repo.mjs <new folder>");
const out = resolve(given);
if ((await readdir(out).catch(() => [])).length > 0) throw new Error(`${out} is not empty`);
const skip = new Set(["node_modules", ".git"]);
for (const [from, name] of [
	[here, "pi-slack"],
	[join(here, "..", "pi-environments"), "pi-environments"],
])
	await cp(from, join(out, name), { recursive: true, filter: (path) => !skip.has(basename(path)) });
await mkdir(join(out, ".github", "workflows"), { recursive: true });
await cp(join(here, "ci", "ci.yml"), join(out, ".github", "workflows", "ci.yml"));
await writeFile(join(out, ".gitignore"), "node_modules/\n");
// The checks want the same line endings on Windows.
await writeFile(join(out, ".gitattributes"), "* text=auto eol=lf\n*.tgz binary\n");
// The front page's links lead into the folder the documents are in.
for (const name of ["README.md", "SECURITY.md", "CONTRIBUTING.md"])
	await writeFile(
		join(out, name),
		(await readFile(join(here, name), "utf8")).replace(/\]\((?=[A-Z]+\.md)/g, "](pi-slack/"),
	);
await cp(join(here, "LICENSE"), join(out, "LICENSE"));
console.log(out);
