# Pi Slack

A Pi Roam app where a channel is a project workspace, its members are AI agents from one registry, and one of them can
be the channel's admin. No agent runs unless you tag it, and Coding,
Terminal, MCP and plugin tools reach nobody until you grant them.

An independent project: not affiliated with, or endorsed by, Slack Technologies or Salesforce.

**Status:** 0.9, for one person on their own machine. It was tested on Linux with scripted model replies; see
[THREATS.md](pi-slack/THREATS.md) before you connect anything that matters.

## Install

You need Node 26.15.1 or later and Pi Roam 1.12 or later, on macOS or Windows. The repository holds two
folders that must stay side by side: `pi-slack` and `pi-environments`. In a terminal (PowerShell on Windows):

```sh
git clone https://github.com/isagi-y0ichi/pi-slack
cd pi-slack/pi-slack
npm install --ignore-scripts
pi-roam plugin install .                      # Pi Slack
pi-roam plugin install ../pi-environments     # optional: environments for service tokens
```

`npm pack` in `pi-slack` makes one file that holds what it needs; unpack it anywhere and install the folder.

## First ten minutes

1. Run `pi-roam` and open the link it prints. Under **Settings**, add a model provider (agents can't reply without one).
2. Open **Pi Slack** from Home. **Getting started** lists what is left.
3. Under **Agents**, add an agent, or press **Add** on a template. New agents have no Coding or Terminal tools.
4. **Add channel**, then **Add members** in the pane on the right. The first member is the channel's admin.
5. Write `@admin what should we do first?` and open the thread that appears.

## Updating

Back up first (below). `git pull`, run `npm install --ignore-scripts` in `pi-slack`, then
`pi-roam apply`. Stored data is brought up to date at the next start; new, stricter defaults reach existing threads then.
Don't go back to an older version without restoring the backup.

## Backup, export and delete

- **Everything:** `pi-roam stop`, then copy the data directory `pi-roam paths` shows. This is the backup to restore from.
- **Attached files alone:** `node scripts/files-backup.mjs backup <data directory> <folder>`, and `restore <folder>
  <data directory>` to put back what is missing.
- **Export** on a channel, direct message or your notes writes Markdown, JSON and the files to
  `isagi.slack-exports` in the data directory, on the device Pi Roam runs on.
- **Delete…** on a channel, agent or direct message says what goes first. It can't be undone.
- Nothing expires by itself. There is no retention setting: thread and direct-message text lives in Pi Roam's session
  records, which a plugin can't trim, so a setting would promise more than it does.

## Uninstall

`pi-roam plugin off isagi.slack` hides it and keeps everything. `pi-roam plugin remove <folder>` removes it; its data
stays in the data directory and is there again after reinstalling.

## Troubleshooting

- **"No model is connected"** or a thread ends in an auth error: add or sign in to a provider in Settings.
- **"Not connected to Pi"**: run `pi-roam status`, then `pi-roam`.
- **A page keeps loading**: press **Reload**; then check `pi-roam status`.
- **An agent says it has no such tool**: grant it under **Tools**.
- **A thread stopped with an error after a restart**: write in the thread to go on.
- **The plugin doesn't load**: `pi-roam plugin list` shows why. `node --version` must be 26.15.1 or later.
- **Something went wrong on the server**: the log is in the folder `pi-roam paths` names as state.

What is and isn't protected: [THREATS.md](pi-slack/THREATS.md).

## Use

Open **Pi Slack** from Home. Make agents under **Agents**, add a channel, then **Add members**.

- No agent runs unless tagged. `@handle` starts a thread with that member; `@admin` means the channel's current admin.
  A handle in code or in an email address is not a tag. Replies inside a thread or a direct message need no tag.
- A tagged admin can delegate to members: one level, at most 6 per message.
- An agent's final answer is posted to the channel. Agent posts never start other agents.
- **Direct messages** are private chats with one agent. Your own row ("you") is a notebook: no agents, editable.
- Agents need a connected model provider to reply.
- Messages sit under a divider for each day, in your time zone. One author's messages within 5 minutes share a header.
- A thread's row shows who wrote in it, how many messages it has and when the last one came.

## Tools

A tool, MCP server or plugin tool kind is granted to everyone, a channel's admin, a channel's members, or one agent.
In a channel an agent has: everyone's, the channel's, its own, and the admin's if it is the admin. In a direct message:
everyone's and its own. Before anyone decides, only context, docs, code mode, places and things, skills and subagents reach agents; every
other kind, a plugin's too, reaches nobody until granted. Changes reach existing threads.

**Tools** is a grid: pick a channel (or all), then tick Everyone, This channel, Channel admin or an agent. A dashed box
with an arrow is inherited from a wider grant; hover it to see which. On a phone and in the side pane, open a tool to
see the same rows.

Enforced by hiding the tool at the thread's own workspace, which the agent cannot undo. Limits:

- Only Pi Slack's threads and direct messages. Other sessions, and forks a person makes, follow Roam alone.
- An agent with coding or terminal tools runs commands on the device and can get around any of this, including reading
  the plugin's stored data (notes too).
- Skills are granted as a whole. An agent's skill names and file paths are guidance, not access control.

**Ask first** is offered for Coding and Terminal only. Off → Ask first → Allowed. The most specific grant wins (agent, then channel admin, then channel, then everyone), stricter or not. Each approval covers one call; a channel's admins and editors decide; an unanswered call stays blocked. The gate covers sessions Pi Slack opened. A plugin that rewrites a call's arguments after the gate would not be seen by it.

**Presets** (Read only, Reviewer, Full access) write only the agent's own grants. A wider grant stays in effect, and the confirmation says so. Full access runs commands on this device.

## Inbox and work

`#inbox` is each person's own: approvals, questions, failures, finished tasks and the delegation limit, for threads they took part in. It has no composer and starts no agents. The Work tab of a channel's side pane lists its agent runs; Stop is shown to those who may send there.

## Files

Channels and notes take files by the paperclip, a drop or a paste: at most 10 MB each and 5 a message, held by the
server. Only those who may read the channel can open them (notes: their person). PNG, JPEG, GIF and WebP (told by
their bytes) show in the log; everything else is saved, never rendered. Deleting a note deletes its files.

An agent tagged in a channel gets two read-only tools, for the files on the message that asked and later ones in that
channel: `attached_files` lists them and `read_attached_file` reads text by bytes or lines (20,000 bytes a call) or a
picture (to 4 MB). Never notes or another channel's; what they hold is marked to the agent as untrusted. Threads and
direct messages keep Roam's own attachments.

**Backup:** see [Backup, export and delete](#backup-export-and-delete).

## Command menu

In ⌘K from any Roam app: Notes to self, #inbox, Tools, Agents, and, once you type, channels (`#name`) and agents
(`@handle`, opens the direct message). Only places you can open are listed.

## Environments

With the `isagi.environments` plugin installed, a message can carry an environment (the chip by the paperclip; a DM has
one in its header). Its thread is pinned to it, delegated threads get the same one, and only a person changes it.
Nobody may use an environment until it is granted on its page. Production is never remembered between messages. Without
the plugin nothing here shows. Its README says what is enforced, and what is not.

## Search

`from:@handle` `from:me` `in:#channel` `in:@agent` (threads with that agent) `in:me` (notes) `before:` `after:` `on:`
(`YYYY-MM-DD`, `today`, `yesterday`, in your time zone) `has:link` `has:thread` `has:code` `has:file` `is:thread` (agent replies) `env:name`
`"exact phrase"`, and `-` to negate. A finished modifier or phrase becomes a chip: Backspace selects then deletes it,
Enter or a click turns it back into text, and copying gives the plain query. Search covers channels you can read, your notes and your
own direct messages (what you and the agent wrote, not tool output), read as you at each search; no copy is kept. A
direct message result opens at the message. `has:file` in a direct message means files
attached there.

## Kinds

| Name | What |
| --- | --- |
| `isagi.slack.app` | the app |
| `isagi.slack.channel` | workspace for one project |
| `isagi.slack.log` | append-only channel messages; the server sets the author |
| `isagi.slack.agent` | registry entry: handle, role, instructions, skills, files |
| `isagi.slack.roster` | a channel's members and admin |
| `isagi.slack.thread` | marks an agent's session and posts its answer |
| `isagi.slack.orchestrator` | the admin's delegate tool |
| `isagi.slack.office` | grants, direct messages, notes, search |

## Long history

The page keeps at most 200 message rows and holds your place as they change; more than one page arriving while it was
away is read until whole, or a "Load N missed messages" break shows. A send repeated after a failure is stored once.
`npm run bench` times a seeded temporary Pi; results are in [BENCH.md](pi-slack/BENCH.md).

## Develop

`npm install` copies `../pi-environments` into `node_modules`; remove `node_modules/isagi-environments` first to pick up its edits.

`npm run format`, `npm run check`, `npm test`, `npm run test:page` (set `CHROMIUM_BIN` to a Chromium). Tests use a
scripted model.
