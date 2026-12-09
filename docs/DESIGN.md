# Design

What `topgun-run` is built to do, the constraints it enforces, and how it is tested. The code cites this
file by section (`DESIGN §n`). Choices made inside these lines are in `../DECISIONS.md`; the threat model
is in `../SECURITY.md`.

## 1. Purpose

An agent reaches many MCP servers while their tool definitions and their raw results stay out of its
context. Servers attach to the runner, not to the session. The agent writes a short TypeScript program
against a typed API; the runner type-checks it, runs it in a sandbox, and returns only the result.

Use it for fan-out (one question over many items), joins across servers, and filtering a large result
before it reaches context. Do not use it for code edits, for one or two calls a direct tool does as well,
for steps where each result needs the agent's judgment, or for writes a person must approve one by one.

## 2. Constraints

Each is enforced by the host or by the sandbox's flags, never by the prompt.

| # | Constraint |
|---|---|
| C1 | The sandbox has no network, no environment, no subprocess, and no file access outside its scratch dir |
| C2 | Keys live only in the host; the program never holds one, and every key value is scrubbed from what it and the agent see |
| C3 | Every outbound call goes through the host |
| C4 | Each project has one list of servers (and of tools where needed); every workbench of the project sees every server on it. A tool not on the list is absent from the types and from `search` |
| C5 | A write that a colleague will read passes `topgun voice check` in the host first; with no `topgun`, such a write refuses |
| C6 | The person's verbs (merge, drop a ticket, a production go-ahead, any tool declared `person`) refuse from a program |
| C7 | Type-check before running, with no remote code: `deno check --no-config --quiet --no-remote --no-npm`, then `deno run --no-config --no-prompt --no-remote --no-npm --v8-flags=--max-old-space-size=256`. A type error makes no call |
| C8 | A deadline kills the run: 30 s by default, 120 s at most, SIGKILL |
| C9 | 8,000 characters to the agent, a per-call byte cap, 50 calls per run |
| C10 | A fresh sandbox per run; only what the program writes to its scratch dir carries over |
| C11 | Tracker and git-host verbs go only through `topgun`'s ports, never through a second path to the same system |

## 3. What the session sees

Two tools. `search` runs a program over the catalogue (`catalog`, `servers`) in the same sandbox and makes
no tool calls; the agent returns only the signatures it needs. `run` executes a program with each server's
namespace in scope. A run returns one report line, then `--- output`, `--- result` and `--- error` sections:

```
ok · 10 calls (context7:10) · 0 errors · 0 denied · 27663 B in · 753 B out · 2905 ms · $0.003
```

The cost appears only when a declaration gives a price per call. Each run also appends one numbers-only
line, with a run id on each inner call, to `runs.jsonl`.

## 4. Adding a server

A declaration (`<home>/servers/<server>.json`) names the transport (a stdio command or a URL), the pinned
version, where its key comes from (a keychain item or a host environment variable, never the value), a
class per tool (`read`, `write`, `colleague-write`, `person`), a price per call where known, and a
hand-written result hint for each tool with no output schema. The project's list says which servers and
tools the project uses. Types are generated from each server's `tools/list`.

**The per-server check** (`topgun-run check-server <name>`): a server is offered only when all six pass,
and the result is kept beside the declaration.
1. Connect at the pinned version.
2. List tools: count, tools with an output schema, size of the definitions.
3. Accept every schema, generate the types, and `deno check` them.
4. One real read call per tool with no output schema returns, its hint is written, and the result holds no
   form of the server's own key.
5. One failing call returns an error in the §6 shape.
6. Every tool that may write is classed, and the isolation probes (§10 T1) still pass with the server attached.

## 5. Sign-in

Key-authenticated servers only. A server that needs OAuth is listed as `sign-in needed` (TG-RUN-008).

## 6. Errors

One shape, so the agent can correct a program in one try:

```
--- error
TG-RUN-007 server error · context7.resolve-library-id · program:3:26
why: Input validation error: query ... received undefined
fix: pass `query` (string). See search for the signature.
retryable: no
```

Fields: code, what failed, where (`program:<line>:<col>` in the submitted text, and `server.tool`), why
(cut to 2,000 characters), fix (one line), retryable. A call to a tool that may write is never retryable.
Inside a program a failed call throws `ToolError` with the same fields.

| Code | Failure |
|---|---|
| TG-RUN-001 | The program fails the type-check, or imports a module outside the run folder; no call was made |
| TG-RUN-002 | The server or tool is not offered for this project |
| TG-RUN-003 | The voice check refused a colleague-visible write, or no voice check is available |
| TG-RUN-004 | The verb is the person's |
| TG-RUN-005 | The deadline killed the run |
| TG-RUN-006 | The output passed the cap and was cut (a warning; the run is still ok) |
| TG-RUN-007 | A server returned an error, passed through |
| TG-RUN-008 | Sign-in needed: the key is missing or refused, or the server needs OAuth |
| TG-RUN-009 | A run limit: calls, call frames, bytes from a server, input size, stdout, scratch quota |
| TG-RUN-010 | The program threw (a runtime error not from a call) |
| TG-RUN-011 | A server is unreachable or failed to start |
| TG-RUN-012 | The scratch dir holds a link that could reach outside it |
| TG-RUN-013 | A call carried a form of a key the host keeps |
| TG-RUN-014 | The runner itself failed |

## 7. Hooks

The runner is a subprocess, so Claude Code's hooks see only the `run` call and its program text, never the
calls inside it. That is why every constraint lives in the host.

## 8. Privacy

Some servers send data off the machine (documentation and web search servers receive the query text).
The rule for programs is a prompt rule, because the host cannot judge meaning: send no private or company
detail to a public server, and do not pass a result from a company server into a query to a public one.
Each declaration marks its server `public` or `company`, and `search` shows it.

## 9. Not in this version

- OAuth sign-in.
- An OS-level sandbox (for example `sandbox-exec` or seccomp) around Deno.
- MCP resources, prompts, sampling, elicitation, progress; non-text content is dropped.
- Recorded result shapes, taint tracking from company to public servers, rate-limit budgets.
- Servers that change their tool list mid-session.

## 10. Acceptance tests

- **T1 Isolation**, one probe per constraint: env (also with the key present in the child env), files
  outside scratch (also through a link and through every import form), network to any host and to an
  allowed MCP host, a Worker, a subprocess, remote imports at check and at run, state from a previous run.
- **T2 Controls**: a tool not offered, a person verb, a colleague-visible write with a leaked term, the same
  with `topgun` absent, a clean write, the call cap. No refused call reaches a server.
- **T3 Task shapes**: a fan-out of 5 with bytes out far below bytes in, a join over 3 or more servers,
  failing calls.
- **T4 Error shape**: a wrong type, a missing argument past `as any`, a server error, a thrown error.
- **T5 Limits**: a sync infinite loop dies at the deadline, a 150 KB result is cut, an echoed key is scrubbed.
- **T6 Per-server check** (§4) on real servers.
- **T7 Report**: every run and refusal writes the report line and one `runs.jsonl` line.

## 11. Interfaces

```
topgun-run mcp      --project <name> [--scope <id>] [--home <dir>] [--topgun <path>]
topgun-run run      --project <name> [--scope <id>] [--timeout <ms>] [--json]   (program on stdin)
topgun-run search   --project <name> [--json]                                   (program on stdin)
topgun-run catalog  --project <name> [--json]
topgun-run check-server <name> [--json]
```

All JSON on stdout; exit 0 only when the outcome is ok. The home defaults to `$TOPGUN_HOME/run` when that is
set, else `~/.topgun-run`.

What the runner calls in `topgun` (all JSON on stdout, exit 0 only on ok): `topgun schema --json` (the
types of the `tracker` and `host` namespaces), `topgun tracker|host <verb> --json` (input JSON on stdin),
and `topgun voice check --json` (text on stdin). `topgun`'s own error codes pass through inside TG-RUN-007
or TG-RUN-003, kept as `upstreamCode`.
