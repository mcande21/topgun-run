# topgun-run

A code-mode runner for Claude Code. The session sees two tools, `search` and `run`, instead of every
tool of every MCP server. The agent writes a short TypeScript program against a typed API; the runner
type-checks it, runs it in a Deno sandbox with no network, environment, subprocess or files (except one
scratch dir), and brokers each call through a trusted Node host that holds the keys and checks policy.
Only the program's console output and return value come back, capped, after one report line.

It was built for Top Gun (an agent framework, whose `topgun` command it calls for tracker, git-host and
voice-check ports), and runs on its own in any Claude Code session.

Design, constraints and acceptance tests: `docs/DESIGN.md`. Choices made inside that design: `DECISIONS.md`.
Threat model and which test proves each constraint: `SECURITY.md`. The three independent security reviews of
this code and the responses, finding by finding: `docs/security-review/`.

## The picture

```mermaid
flowchart LR
  S["Claude Code session<br/>sees: search, run"]
  TC["host: deno check<br/>(--no-remote --no-npm)"]
  SB["Deno sandbox, fresh per run, under a supervisor<br/>no net, env, subprocess;<br/>read/write only the scratch dir"]
  G["host: module-graph gate<br/>(nothing outside the run folder)"]
  Y["host: schema printer<br/>(server schemas are untrusted)"]
  P["host policy on every call<br/>project's list, tool classes, person verbs,<br/>voice check, key check, call and byte caps"]
  K["keys: keychain or host env<br/>(never in the sandbox)"]
  M["MCP servers<br/>Context7, Exa, AWS docs, mcp-atlassian"]
  T["topgun tracker / host / voice<br/>(--json; absent: fail closed)"]
  R["host: deadline (SIGKILL), output cap,<br/>key scrub, report line, runs.jsonl"]
  S -->|program| G --> TC --> SB
  SB <-->|"RPC over stdin/stdout"| P
  K --> P
  P --> M
  M -->|"tools/list"| Y -->|"types.ts (type declarations only)"| TC
  P --> T
  SB --> R -->|"report line + result"| S
```

## Install and run it alone

Built and tested with **Node v20.20.1** and **Deno 2.9.8** (V8 15.0.245.2, TypeScript 6.0.3) on macOS
(arm64). It needs Node 20 or later and Deno 2.x on PATH. Nothing is installed globally. Runtime
dependencies: `@modelcontextprotocol/sdk` 1.32.2 and `typescript` 6.0.3 (its parser verifies the generated
types), pinned in `package-lock.json`.

```sh
cd topgun-run
npm ci                      # pinned dependencies from package-lock.json
npm test                    # the offline acceptance tests (T1-T5, T7, plus a stub T6)
```

Set up a home (default `~/.topgun-run`, or `$TOPGUN_HOME/run`, or `--home <dir>`), check a server, and try a run:

```sh
bin/topgun-run catalog --project demo         # a new home gets Context7; a new project's list names it
bin/topgun-run check-server context7          # a server is offered only after its check passes
echo 'return (await context7.resolveLibraryId({ libraryName: "zod", query: "zod schemas" })).slice(0, 400);' \
  | bin/topgun-run run --project demo
```

Register it as an MCP server in a Claude Code session (run this yourself; the build never touches your Claude settings):

```sh
claude mcp add topgun-run -- /path/to/topgun-run/bin/topgun-run mcp --project demo
```

### Commands

| Command | What it does |
|---|---|
| `topgun-run mcp --project <name> [--scope <id>] [--home <dir>] [--topgun <path>]` | stdio MCP server with `search` and `run` |
| `topgun-run run --project <name> [--scope <id>] [--timeout <ms>] [--json]` | run the program on stdin |
| `topgun-run search --project <name> [--json]` | run a program over `catalog` and `servers` (makes no tool calls) |
| `topgun-run catalog --project <name> [--json]` | connect, list tools, generate the types, show each server's status |
| `topgun-run check-server <name> [--json]` | the per-server check (DESIGN §4), kept as `servers/<name>.check.json` |

`--project` names the project whose list of servers is used (see below). `--scope` keys the
scratch dir (`<home>/scratch/<scope>`); default `default` for the CLI and a per-session id for `mcp`.
`--json` returns `{runId, outcome, report, logs, result, error?, warnings, truncated}`; when the output was
cut at the cap, `output` (the cut sections) replaces `logs` and `result`. Exit code 0 only when the outcome is ok.

Program output comes back framed: every line the program wrote starts with `| `, so only the runner writes
lines that start a section (`--- error`, `TG-RUN-…`). Control characters are stripped and this machine's
paths are shown as `<home>`, `<tmp>` and `~`.

Each write that left the runner gets one line after the report line, before the program's output:
`write <class> <server>.<tool> <target> <outcome>`, where the target is the input's `key`, `id`, `source`
or `branch`, with spaces shown as `_`. Reads and refused calls get none. When the lines alone would pass
the output cap, the last ones become one `write ... <n> more writes not shown` line.

A `tracker` or `host` call runs with the session's `--project`, in the worktree of the session's mission
when one is found (from `--scope`, else from the launch's latest load), else in the folder the runner
started in. A result over `maxResultBytes` (2,000,000 by default) is refused with `TG-RUN-009`. The
catalogue is rebuilt when the `topgun` binary changes path, size or modification time; after a rebuild
that keeps all three, run `topgun-run catalog`.

## Declaring a server

One file per server in `<home>/servers/<name>.json`. See `examples/servers/`.

```json
{
  "name": "exa",
  "transport": { "type": "http", "url": "https://mcp.exa.ai/mcp" },
  "version": "3.7.0",
  "visibility": "public",
  "auth": "key",
  "keys": [{ "env": "EXA_API_KEY", "header": "x-api-key" }],
  "tools": {
    "web_search_exa": { "class": "read", "hint": "Text blocks: `Title:`, `URL:` ...", "probe": { "query": "...", "objective": "...", "numResults": 1 } },
    "agent_run": { "class": "person" }
  }
}
```

- `transport`: `http` with `url`, or `stdio` with `command`, `args` and non-secret `env`.
- `version`: the pinned version. The server must report exactly this, or its tools are not offered.
- `keys`: each names `env` (a host environment variable) or `keychain` (a macOS keychain item, read with
  `security find-generic-password -s <item> -w`), never the value; `header` (http, `bearer: true` for
  `Authorization: Bearer`) or `childEnv` (stdio) says how the server gets it. `auth: "oauth"` is listed as
  `sign-in needed` (TG-RUN-008) and never offered.
- `tools.<name>.class`: `read`, `write`, `colleague-write` (passes `topgun voice check` first; refuses when
  `topgun` is absent), or `person` (always refused from a program). A tool with no class is not offered.
- `hint`: one hand-written line for a tool with no output schema: what the text looks like, and its soft-error
  pattern. `probe`: the input check-server uses for one real call. `price`: dollars per call, for the report.
- `portOwned`: `{ "tracker": ["jira_*"] }` marks tools that reach a system a `topgun` port owns (C11); they
  are never offered, whatever the project's list says.

**The project's list** is the one list of servers for a project; every workbench of the project
sees every server on it. It lives at `$TOPGUN_HOME/projects/<project>/run/servers.json` with Top Gun (whose
runner home is `$TOPGUN_HOME/run`), else at `<home>/projects/<project>/run/servers.json`. A project with no
list yet gets one naming Context7, and a new home gets the Context7 declaration (`examples/servers/context7.json`).
`servers` maps each server (and the port namespaces `tracker`, `host`) to `"*"` or a list of tool names (a
trailing `*` matches a prefix). `tracker` and `host` are offered with every verb when the list does not name
them, so a list only names one to narrow it; `person` adds person verbs as `server.tool`; `limits` may set `timeoutMs`
(at most 120000), `maxOutputChars`, `maxCalls`, `maxResultBytes`. See `examples/projects/example/run/servers.json`.

Then run `topgun-run check-server <name>`. It must pass all six steps (connect at the pin; list tools;
every schema accepted and the types checked; a real read call per schema-less tool with its hint written and
no form of its own key in the result; a failing call in the error shape; every possible write classed and the
isolation probes still blocked). Change the declaration and the check must run again.

Server schemas are untrusted. A schema with a `$ref` that is not an internal `#/` pointer, or one over the
size, depth or width bounds, makes its tool unusable and fails the check. Types are printed by the runner
itself from a small subset of JSON Schema, in a worker with a time and memory budget; generator keywords
such as `tsType` are ignored, and output schemas are never compiled into a validator in the host. A server
whose schemas or tool list misbehave costs only its own tools, never the catalogue or the host.

**mcp-atlassian** (`examples/servers/mcp-atlassian.json`): Confluence reads with an API token
(`CONFLUENCE_API_TOKEN`), Jira tools off through `portOwned`. Fill in your site URL and user name. Its
tool names and hints are not verified yet: the first `check-server` will name the tools to class and show a
sample of each result to write the hints from.

## Tests

```sh
npm test            # tsc (checkJs) + T1 isolation and imports, T2-T7, the MCP surface, the review fixes, project lists
npm run test:live   # T3 and T6 against Context7, AWS Knowledge and Exa (needs network; Exa needs EXA_API_KEY)
```

`npm test` uses a local stub MCP server (`test/stub/server.js`, stdio and HTTP on 127.0.0.1), hostile
servers that echo their key (`test/stub/echo-server.js`) or carry hostile schemas (`test/stub/evil-schema-server.js`),
and a fake `topgun` (`test/fake-topgun/topgun`); it needs no network and writes only to temp directories. Every T1
probe is its own test and prints what it attempted and what blocked it:

```sh
node --test --test-name-pattern "T1 symlink-planted" test/probes/t1-isolation.test.js
```

**T6 for mcp-atlassian needs a real Atlassian site and token** and is skipped in `test:live`. The offline suite proves
that without a token `check-server mcp-atlassian` stops at sign-in (TG-RUN-008) and names the variable.

## Not in this version

- OAuth sign-in. Key-authenticated servers only.
- An OS-level sandbox (`sandbox-exec`, seccomp) around Deno. The module-graph gate and Deno's permission
  model are the boundary; see SECURITY.md.
- MCP resources, prompts, sampling, elicitation, progress. Tools only; non-text content is dropped.
- Recorded result shapes, taint tracking from company to public servers, rate-limit budgets in the report.
- `list_changed` mid-session.
- The `topgun` crate itself. The port interface is implemented and fails closed while `topgun` is absent.

## Layout

```
bin/topgun-run          launcher: checks Node and Deno, starts the host
src/host/               cli, mcp-server, context, home, config, connections, keys, policy, ports, mission,
                        catalog, schema (untrusted schema printer), typegen and typegen-worker,
                        verify-types, graph (module-graph gate), runner, sandbox, supervisor, watchdog,
                        scratch, report, untrusted, errors, probes, check-server
src/sandbox/prelude.ts  in-sandbox: __call RPC, console capture, ToolError
test/probes/            T1 isolation and T1 imports
test/tasks/             T2-T7, the MCP surface, f2-f10 and n1-n4 (review fixes), project lists
test/live/              T3 and T6 against real servers
examples/               server declarations and a project list
docs/                   DESIGN.md; security-review/ (both reviews, their probes, and the responses)
```

## License

MIT. See `LICENSE`.
