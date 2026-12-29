#!/usr/bin/env node
// Copies Pi Slack's attached files out of a Pi's data directory, or back into it. Works on macOS, Windows and Linux.
//   node files-backup.mjs backup  <Pi data directory> <folder to copy into>
//   node files-backup.mjs restore <folder made by backup> <Pi data directory>
// A restore adds what is missing and never replaces a file. Stop Pi Roam first. This is the files alone: the messages
// are in Pi's own store, which is backed up with the whole data directory.
import { cp, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

const FOLDER = "isagi.slack-files";
const [what, from, to] = process.argv.slice(2);
const usage = () => {
	console.error("usage: files-backup.mjs backup|restore <from> <to>");
	process.exit(2);
};
if ((what !== "backup" && what !== "restore") || from === undefined || to === undefined) usage();

// The source holds the folder in both directions: a backup of a backup's parent is the same layout as the Pi's.
const source = join(resolve(from), FOLDER);
const target = join(resolve(to), FOLDER);
if (!(await stat(source).catch(() => undefined))?.isDirectory()) {
	console.error(`no ${FOLDER} folder in ${resolve(from)}`);
	process.exit(1);
}
await cp(source, target, {
	recursive: true,
	force: false,
	errorOnExist: false,
	filter: (path) => !path.endsWith(".part"),
});
console.log(`${what === "backup" ? "Copied" : "Restored"} to ${target}`);
