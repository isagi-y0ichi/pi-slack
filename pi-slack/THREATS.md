# What Pi Slack protects, and what it doesn't

Each fence is code, not an instruction to a model. A hostile message, file or service answer can persuade a model; it
can't get past these.

## Fences

| Fence | How it works | Test |
| --- | --- | --- |
| What an agent may call | `reach.ts` is a closed list from tool name to the kind of thing that must be granted. `live-server.ts` `check()` judges every call by the grants of now; `gate.ts` asks it before every tool call, nested code-mode calls and subagents included, and refuses when it gets no answer. An unknown tool is refused. | `test/reach.test.ts` |
| Changing tools, roles, places, instructions | Verbs `make`, `config`, `switch`, `configure` and every unlisted tool are refused, so an agent can't remove its own role or replies, rename things, ask for more rights or make tools. | `test/reach.test.ts` |
| Default off | Only the tools of Pi's own that stay inside a session reach agents before anyone decides: context, docs, code mode, places and things, skills and subagents (`grants.ts` `FOR_EVERYONE`). Every other kind, a plugin's that Pi Slack has never heard of too, reaches nobody until granted: Coding, Terminal, plugin tools, port forwards, MCP servers, `mcp.json`, project tools (they comment on the project folder, which channels may share), model tools (they spend money and write files), agent to agent and environments. | `test/review.test.ts`, `test/flow.test.ts`, `test/reach.test.ts` |
| Subagents | They run through the same gate with their thread's grants, environment and denials. | `test/reach.test.ts`, `test/env.test.ts` |
| Approvals | Only a signed-in person answers a request. Waiting calls are listed oldest first (`order.ts`), and a press on a card that moved in the last 0.7 s decides nothing (`still.ts`). A card shows controls, zero-width and direction marks as their codes (`args.ts`). A denied identical call stays refused until that run ends, then may be asked again. | `test/pure.test.ts`, `test/approval.page.ts`, `test/order.page.ts`, `test/reach.test.ts` |
| Who calls what | Office, roster and notes methods refuse an agent's worker. Gate calls are for the session's own worker. Inbox, files and feed are for their person or for who may read the session. | `test/security.test.ts`, `test/bounds.test.ts`, `test/files.test.ts` |
| Who wrote a message | The server sets the author from the caller. An agent's post starts no thread, so agents can't tag agents. | `test/flow.test.ts` |
| Answers on screen | Raw tags stay words, pictures are never loaded, a link says which host it goes to, mentions in answers do nothing. | `test/v8.page.ts`, `test/pure.test.ts` |
| Files | Stored by id, never by name; names lose controls and direction marks; type is read from the bytes; only raster pictures show inline; 10 MB each. An agent reads only its own channel's files sent since its thread began. | `test/files.test.ts`, `test/security.test.ts` |
| A thread's environment | Each call is judged by the grants of now, by Pi Slack's gate and again by the environments plugin, which asks Pi Slack; sessions are bound again at every start. | `test/review.test.ts` |
| Where a secret goes | Only an Admin changes or tests an environment; changing an address, header or token request removes the saved secrets. A call a person is asked about is shown whole or refused. | pi-environments `test/review.test.ts`, `test/card.page.ts` |
| Environment tokens | A token is held in memory by the environments plugin, which makes the request itself. No tool, agent, page, transcript or log receives it. | pi-environments `test/` |
| Upgrades | A new default reaches sessions that already exist, at the first start of the new version, and they are refused until then because the gate reads today's grants. A store written by a later release is refused. | `test/upgrade.test.ts` |
| A stop mid-work | What is to be started is written with the message that asks for it; answers are keyed; half files are swept. | `test/crash.test.ts` |
| Export and delete | People only. A channel's export and counts need its read access, and a name that is no channel is refused; a direct message's its person; removal runs as the caller, so Pi's permissions decide. | `test/data.test.ts`, `test/security.test.ts` |
| A failed update of a session | Only a session Pi says isn't there is passed over; any other failure is said and counted. Tool calls are judged by today's grants whether or not the update worked. | `test/reach.test.ts` |

## Not protected

- **Coding and Terminal run on your machine as you.** An agent granted them can read and change anything you can: the
  Pi's data, secrets, other channels' files, and Pi Slack itself. Grant them to few agents, keep "ask first" on, and read
  the command before allowing it. "Ask first" is a check by you, not a sandbox.
- **A granted tool is trusted as far as it goes.** MCP servers and plugin tools act with their own rights; grants don't
  look inside them.
- **Text an agent reads can steer it** (messages, files, web and service answers). The fences limit what it can then do,
  not what it says. Treat answers as claims.
- **Anyone who can view the Pi** sees agents' instructions and the grants.
- **No encryption at rest.** Messages and files are plain files in the Pi's data folder.
- **Releases before 0.9.0** don't refuse data written by a later one; don't go back without a backup.
- A stop between making a session and recording it leaves an empty session nobody can reach.
- Pi resumes a run that a stop interrupted; it can end in an error inside the thread, with nothing posted to the channel.
  Say something in the thread to go on.

- A skill or instruction taken away stays in a thread's prompt if that thread could not be updated (it is logged).
- After a page loads, approval cards fill in one by one and can move. A press on one that just moved is ignored, but
  look at the card before pressing. A key press (Enter, Space) follows the focus and always counts.

## Advice

Back up before upgrading. Give production environments to as few agents as possible. Keep the Pi off networks you don't
trust.
