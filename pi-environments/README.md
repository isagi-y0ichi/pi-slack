# Environments

A place an agent's tool can act: a base URL, how to get a token for it, and who must be asked first. The server makes
the request and attaches the token itself. **A tool, an agent, a page, a transcript, a log line or an error never
receives a token.**

## Set one up

Add an **Environment**, then in its settings: name, base URL, allowed hosts (nothing else is called; name company hosts
under "on a private network" too), token source, approval rules. Save, save its secrets (write only), Test connection.

Sources shipped: **A fixed secret**, and **Ask a token service** (URL, method, headers and body with `{secret:key}`,
JSON pointers to the token and its expiry, how early to fetch again).

## Rules

Reads: Allowed, Ask first or Off. Changes: Ask first, Off or Allowed (never Allowed in production). A session's grant
(`allow`, `ask`, `off`) also applies and **the stricter wins**; this differs from grants among tools, where the most
specific wins. A tool that declares no effect counts as a change. An approval covers one call with those arguments, that
environment and that URL; editing the environment while it waits voids it.

Denying a call may carry a reason; the agent reads it as your words. The same call, unchanged, is then refused without
asking again until that run ends.

## For other plugins

```ts
import { Connectors, type Connector, Link, TokenSources } from "isagi-environments/link";
```

- **Connector** (agent tool): `{ name, title, description, input, effect, summary, request }`. Contribute the list to
  `Connectors` once, in both `server.ts` and `worker.ts`. Each becomes `env_<name>`, with `environment` required.
- **Token source**: `{ id, title, fields, secrets, get, invalidate?, marginMs? }`. Contribute to `TokenSources` on the
  server, and try it with `conformance(source, setup)` from `isagi-environments/conformance`.
- **Server code**: `Link.request({ environment, method, path, query, headers, body, by })`. No person is asked (your
  code is trusted); it is audited. `Link.bind` gives a session an environment; without it the tools refuse.

The demo connectors in `demo/` are a separate plugin over the fake service: `npm run fake`. Copy the folder out to
install it: plugins can't lie inside one another.

## What is and isn't enforced

Enforced on the server: https (http only to this machine), the exact host list, checked addresses (no link-local or
cloud metadata; private only when listed), no redirects followed, no caller `Authorization`, `Host` or `Cookie`, time
and size limits, one retry after 401 for GET and HEAD only, tokens redacted from answers. Only an Admin changes or tests
an environment, and changing where a token or secret goes removes the saved secrets. A person asked about a call is
shown all of it (a call too large for that is refused), and a connector's `read` counts only for GET and HEAD.

Not enforced:

- **Agents with Coding or Terminal tools on the same device** run as your user. They can read Pi's vault key file and
  data, and so decrypt saved secrets, whatever this plugin does. Give such tools only to agents you trust with the
  secrets, or run them on another machine. A sandboxed machine would plug in there; none ships.
- Installed plugins are trusted code. `Link.request` asks nobody.
- A service that echoes a token in a form of its own (split, encrypted, compressed) is not recognised.
- An answer's body is otherwise given to the agent as it is (first 20,000 characters), and is untrusted text.
- The token service is under the same host list and address rules as the API.

## Windows

No shell scripts, POSIX paths, symlinks or file modes are used, and names never become file names. Pi's file vault key
is protected by file permissions on POSIX only; on Windows `chmod` does nothing, so its protection is your user
account's. **Nothing here has been run on Windows.**
