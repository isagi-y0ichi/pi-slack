# Changelog

## [0.9.1] - 2026-12-29

### Security

- While the pointer is on a waiting call, newer messages wait too, so its buttons stay where they are.
- Pi Slack no longer waits for the environments plugin when that is switched off or does not answer.
- **After upgrading, look at the Tools page.** A tool a plugin adds now reaches nobody until you grant it; before, one
  nobody had set reached every agent. If your agents used such a tool without a grant, grant it. Grants you have set,
  and the tools of Pi's own that everyone had, are unchanged.
- Open approvals are listed oldest first, and a new one comes below them, so it cannot move under a press aimed at
  another. A card that moved takes no press for 0.7 seconds.
- A thread's environment is judged by the grants of now at every call, and every session is bound again at a start.
- A name that is no channel can no longer be counted or exported as one, which reached another person's notes files.
- Removing a channel, agent or direct message also removes its thread counts, start records and environment choice.
- With the environments plugin of this release: only an Admin changes or tests an environment, a call too large to show
  whole is refused, and a card shows every header and marks hidden characters.

### Fixed

- A message whose agent lost its connection while starting waited for the next restart; it is now sent again at once.
- A thread's record could come back when its channel was deleted while an answer or a change of grants was being saved.

## [0.9.0] - 2026-12-29

### Security

- Every tool call is judged by the server against today's grants, subagents and code mode included. An agent can no
  longer remove its own role or replies, rename things, ask for more rights or make tools.
- Project tools and model tools now reach nobody until granted. The new defaults reach threads that already exist.
- Raw tags in answers stay words; file names and progress text lose unseen and direction marks.
- Fixed: an upgraded Pi could refuse stored approval requests from before 0.8.0.
- Approve and Deny ignore a press on a card that moved in the last 0.7 seconds, so it cannot decide the wrong call.

### Added

- Pick an agent's icon from 15 drawn ones, or keep the automatic face.
- Export of a channel, direct message or notes to Markdown and JSON with files.
- Delete for a channel, agent or direct message, saying what goes first.
- A script that backs up and restores attached files.
- THREATS.md, SECURITY.md, CONTRIBUTING.md and a CI workflow.

### Fixed

- Getting started: aligned columns, equal buttons, one highlighted next step.
- More room between messages than inside one.
- A stop in the middle of a post, delegation, answer or upload no longer loses, doubles or strands work.
- A page that left could cut short work the server had begun.
- A channel, agent or direct message removed anywhere in Pi takes its grants, inbox items and rows with it.
- Loading that fails or takes long now says so and offers a way on.
- Focus returns to the button after closing a dialog; compact density keeps names off the pictures.

## [0.8.1]

### Security

- Coding, Terminal and Plugin tools, port forwards and MCP servers now reach no agent until you grant them. Before, one
  nobody had set reached every agent. If your agents relied on that, grant them on the Tools page.

### Fixed

- An empty channel said its admin takes untagged work. It does not: only a tag starts an agent.
- One notice instead of two about the missing model while Getting started shows.

## [0.8.0] - 2026-12-29

### Added

- A getting-started checklist, four starter agents (granted no tools of their own), and what an empty channel still lacks.
- A Help page, with search filters and keys listed from the code.
- Actions on a message: copy, copy link, save to notes, ask an agent. Notes can be copied.
- What a working thread is doing, on its row and in the Work tab.
- A compact density, and an optional reason when denying a call.

### Changed

- Agent answers are drawn as Markdown; raw HTML stays text, no picture is loaded and links name their host.
- Members in the side pane have a "..." menu; removing the admin or a busy agent asks first.
- One banner when no model is connected or the app is offline.
- A call you denied is not asked for again, unchanged, in the same run.

## [0.7.1]

- Fixed: a remembered environment that has since been marked production is no longer picked for you.
- Fixed: searching right after opening a channel could throw you back to the channel and clear the search.

## [0.7.0]

- Environments, when the `isagi.environments` plugin is installed: pick one by the paperclip or in a DM's header. It pins the thread; delegated threads get the same one. Production is marked in words and never remembered.
- An Environments page: who may use each, its settings, secrets (write only), a connection test and an audit list.
- `env:name` finds channel messages sent with that environment.

## [0.6.1]

- Faster start: the Work tab follows running and recent threads, not every thread a channel ever had.
- The first message after a "missed messages" break shows who wrote it and when.

## [0.6.0]

- A send carries a number: a repeat stores nothing new and starts no second thread or delegation. A failed send keeps the draft and offers Retry.
- Message order is assigned by the server and holds when the clock goes back.
- More than one page arriving while the page was away is read until whole, or a "Load N missed messages" break shows where it is not.
- A channel keeps at most 200 message rows in the page and holds your place as they change.
- Thread counts go on from the last counted entry.
- Agents tagged in a channel can list and read the files on that message and later ones.
- A direct message found by search opens at the message.
- Search reads up to 5,000 messages of each channel for its first page.
- `npm run bench` and BENCH.md.

## [0.5.1]

- Fixed: a file attached just as a channel opened was ignored; it now waits and uploads.
- Fixed: a file could not be the first thing in a new channel.
- Sent files are listed one under the other.

## [0.5.0]

- Files in channels and notes: paperclip, drop and paste; 10 MB a file, 5 a message; images show, the rest download. Agents are told names only.
- Pi Slack's pages, channels and agents in ⌘K.
- Search covers your own direct messages, and `has:file`.
- A request's text says what the card says (run a command, edit a file, ...).

### Security

- Past 1,000 rows, whole-table reads silently dropped the newest ones: a new session's Ask first tool could run without asking, grant removals could miss sessions, and new items and summaries could not show. Every read now goes to the end, open approvals and items that need you are always sent, and a session that carries the plugin's mark but has no readable record is refused.

## [0.4.3]

- Smaller text inside approval cards.

## [0.4.2]

- Approvals are cards: a command, a file edit as removed and added lines, or new file contents, with hidden characters marked and the call as sent a press away.

## [0.4.1]

- Fixed: on touch screens, follow-up messages in channels wrapped too early.
- Fixed: Delete or Edit pressed while a note was still saving was ignored; they are off until it is saved.
- Fixed: a read mark could be lost, and Message could be ignored while direct messages were loading.

## [0.4.0]

- A built-in `#inbox` per person, a Work tab with running agents, and "Ask first" approvals for Coding and Terminal.
- An agent's answer shows once, under the message that asked. Presets for an agent's tools.
- A one-line composer that grows; search moved into Pi Roam's title bar; kept avatar colours.
- Data from 0.3.0 is kept.

## [0.3.0]

- Several agents are picked in a multi-select combobox.
- Tools is a grid with fixed cells that shows inherited grants.
- Finished search modifiers show as chips.
- Day dividers, grouped messages and thread rows with participants and counts.
- More distinct avatars.
- Data from 0.2.0 is kept; thread counts are added in a new table.

## [0.2.0]

- A registry of agents with pixel avatars; channels have explicit members and one admin.
- Agents run only when tagged (`@handle`, `@admin`). The admin can delegate, and answers are posted to the channel.
- Tool grants at four levels, enforced in Pi Slack's threads and direct messages.
- Direct messages, notes to yourself, search, and a collapsible side pane.
- Data from 0.1.0 is not migrated.

## [0.1.0]

- Channels, a message log with paging, agent members, `@mention` threads and a details pane.
