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

What the runner calls in `topgun`: `topgun schema --json` (the types of the `tracker` and `host`
namespaces), `topgun tracker|host <verb> --json --project <project>` (input JSON on stdin),
`topgun voice check --json` (text on stdin) and `topgun worktree list --json`. The tests use a fake
`topgun` (`test/fake-topgun/topgun`) that follows this contract.

- **Offered by default.** When `topgun` is available, every project offers `tracker` and `host` with all
  their verbs unless its list names them; a list that names one narrows it (`"tracker": { "tools": ["read"] }`, or `[]` for none). The
  list file is never rewritten to add them.
- **Where a port call runs.** The host alone sets the project and the working folder: `--project` is the
  session's, whatever the program's input holds, and the folder is the worktree of the session's mission.
  The mission is `--scope` when a worktree of the start folder's repo carries it, else the latest mission in
  the launch's load record (`$TOPGUN_HOME/state/<project>/loads/$TOPGUN_LAUNCH_ID.json`), read on each run.
  The worktree comes from `topgun worktree list --json` and must be a worktree of the same repo. With no
  mission or no worktree, or when a read fails, the call runs in the runner's start folder. The voice check
  runs in the same folder and takes no `--project`: `topgun` reads the project from the folder's origin.
- **Result cap.** A port result over `limits.maxResultBytes` (default 2,000,000) is refused with
  `TG-RUN-009`, naming its size and the cap, and never reaches the program. A person verb is refused with
  `TG-RUN-004` before any call; its fix names the command with `--project`.
- **Write lines.** After the report line, one line per call of class `write` or `colleague-write` that
  left the host: `write <class> <server>.<tool> <target> <outcome>`. The target is the input's `key`,
  `id`, `source` or `branch`, else `-`, with its spaces shown as `_`. Reads and refused calls add none. The
  lines come before the program's output and count against the output cap; the program's output is cut to
  fit first. When the lines alone would pass the cap, the last ones give way to one
  `write ... <n> more writes not shown` line.
- **The catalogue follows the binary.** Its cache key holds the resolved path, size and modification time
  of `topgun`, so a new build at the same path rebuilds it. A rebuild with the same size and the same
  modification time is not seen: run `topgun-run catalog` to refresh it.

**The JSON contract between `topgun` and `topgun-run`.** This block is the same, word for word, in `topgun`'s `docs/spec/RUST-CRATE.md` ("For the runner") and in `topgun-run`'s `docs/DESIGN.md` §11. Change both or neither.

Every call writes one JSON value to stdout and nothing else there. Exit 0 only when the outcome is ok.

*1. `topgun schema [tracker|host|task|note|all] --json`.* No stdin. Default `all`. Exit 0 with namespace → verb → `{class, description, input, output}`:

```json
{
  "tracker": {
    "read": {
      "class": "read",
      "description": "Read one ticket.",
      "input": { "type": "object", "properties": { "key": { "type": "string" }, "fields": { "type": "array", "items": { "type": "string" } }, "comments": { "type": "integer" } }, "required": ["key"] },
      "output": { "type": "object", "properties": { "key": { "type": "string" }, "url": { "type": "string" }, "title": { "type": "string" }, "state": { "type": "string" } }, "required": ["key", "url", "title", "state"] }
    }
  },
  "host": {
    "cr_merge": { "class": "person", "description": "Merge a change request. The person's act.", "input": { "type": "object", "properties": { "id": { "type": "integer" } }, "required": ["id"] } }
  },
  "task": {
    "done": { "class": "write", "description": "Tick a task of the mission's change and commit it, in the working folder.", "input": { "type": "object", "properties": { "task": { "type": "string" }, "message": { "type": "string" }, "add": { "type": "array", "items": { "type": "string" } } }, "required": ["task", "message"] } }
  }
}
```

`input` and `output` are JSON Schema objects. `output` may be absent. `class` is `read`, `write`, `colleague-write` or `person`. Verb names are exactly the verbs of CONVENTIONS §3 and §4, in snake_case. The runner offers them in camelCase (`tracker.setState`, `host.crMerge`).

| Namespace | Verb | Input on stdin | Output on exit 0 | Class |
|---|---|---|---|---|
| tracker | `read` | `{key, fields?, comments?}` | `Ticket` | read |
| tracker | `search` | `{state?, parent?, assignee?, label?, text?, updated_since?, limit?, cursor?}` | `{items: TicketBrief[], next_cursor}` | read |
| tracker | `frontier` | `{parent?, label?}` | `TicketBrief[]` | read |
| tracker | `create` | `{title, body, type, parent?, labels?, fields?}` | `{key, url}` | colleague-write |
| tracker | `update` | `{key, title?, body?, acceptance?, labels_add?, labels_remove?, add?}` | `Ticket` | colleague-write |
| tracker | `comment` | `{key, body}`, or `{key, form, <slots>}` | `{id, url}` | colleague-write. `form` is `ready`, `review`, `done`, `stuck`, `released`, `status` or `decision`; its slots are the `--form` flags in snake_case (`blocked_by`, `follow_up`), and the body is the text `--form` makes from them. A missing slot, an unknown form, or both `body` and `form` is TG-USE-001 |
| tracker | `set_state` | `{key, state}`, `state` a neutral state | `{from, to}` | write. `state: "dropped"` refuses with exit 4, TG-TRK-007 |
| tracker | `link` | `{key, kind: "blocks" \| "blocked_by" \| "relates" \| "parent", target}` | `{ok: true}` | write |
| tracker | `attach` | `{key, kind: "change" \| "cr" \| "doc", url, title}` | `{ok: true}` | write |
| tracker | `claim` | `{key}` | `{key, assignee}` | write |
| host | `repo` | `{}` | `{web_url, default_branch, integration_branch, protected: string[]}` | read |
| host | `cr_find` | `{branch}` or `{id}` | `CR` or `null` | read |
| host | `cr_open` | `{source, target, title, body, draft?, reviewers?}` | `{id, url}` | colleague-write |
| host | `cr_update` | `{id, title?, body?, draft?}` | `CR` | colleague-write |
| host | `cr_status` | `{id}` | `{state, head_sha, approvals, mergeable, pipeline, unresolved}` | read |
| host | `pipeline_status` | `{sha}` or `{ref}` | `{status, url, jobs: [{name, status, url, manual}]}` | read |
| host | `cr_threads` | `{id, unresolved?}`, `unresolved` default true | `Thread[]` | read |
| host | `cr_comment` | `{id, body, path?, line?}` | `{thread}` | colleague-write |
| host | `cr_reply` | `{id, thread, body}` | `{ok: true}` | colleague-write |
| host | `cr_resolve` | `{id, thread}` | `{ok: true}` | write |
| host | `job_log` | `{id, job}` | `{text}`, the last 200 lines | read |
| host | `cr_merge` | `{id}` | `{sha}` | person. On this route it refuses with exit 4, TG-HOST-002 |
| task | `done` | `{task, message, add?}` | `{task, commit, files, ticked, left, next}`, `commit` the full sha, `next` the next task id or `null` | write. Runs `topgun task done` in the working folder |
| note | `write` | `{doing?, next?, ask?, answered?}`, a field left out keeps its text | `{written: true, path}`, or `{written: false, reason}` | write. Runs `topgun rtb note` in the working folder |

`Ticket`, `TicketBrief`, `CR` and `Thread` are the records of CONVENTIONS §3 and §4, with the same field names. `null` is a valid output.

*2. `topgun api <namespace> <verb> --json`, and `topgun tracker <verb> --json` and `topgun host <verb> --json`.* The input object on stdin (`{}` when the verb takes none). For `tracker` and `host` the two shapes give the same stdout and exit, also with `--project` and `--mention`. The `task` and `note` routes take no flag beside `--json` (TG-USE-001). An unknown namespace is TG-USE-001, and its `fix` names the namespaces. The `task` and `note` inputs refuse an unknown field (TG-USE-001): no field sets the project, the home, the mission or the folder. `task.done` refuses as `topgun task done` does (TG-TASK-001 to -003, a voice refusal, a warning under `--deny-warnings`), with exit 1, and leaves the worktree, the index and `tasks.md` as they were. `note.write` exits 0 when the note is written, else as `topgun rtb note`, at least 1. Exit 0 with the output above. On a failure, a non-zero exit and:

```json
{ "error": { "code": "TG-TRK-002", "kind": "not_found", "message": "PROJ-12 not found in project ACME", "severity": "error", "why": "…", "fix": "topgun tracker search --text \"retry queue\"", "who": "agent" } }
```

`code` and `message` are always there. `kind` is there for the five port failures: `unreachable`, `not_found`, `forbidden`, `invalid_transition`, `invalid_fields`. TG-TRK-010 (no login) has no `kind`, because no request reached the tracker. The other fields are the `--json` diagnostic fields (`severity, what, file, line, row, why, fix, who, run, data`), each when it is set. Exits: 1 for wrong input (TG-TRK-002, -004, -005, -006, -009, -011, -012, -013, TG-HOST-003, -004, and a voice refusal TG-VOICE-001 or -003 from a write verb), 2 for usage (TG-USE-001: an unknown verb, or stdin that is not JSON), 3 for the environment (TG-TRK-001 `unreachable`, TG-TRK-003 `forbidden`, TG-TRK-010 no login), 4 for the person's act (TG-TRK-007, TG-HOST-002). Exit 3 also carries TG-VOICE-005 from a write verb: the voice check did not run. A write verb that gets TG-VOICE-005 sends nothing and returns it unchanged inside its own `error` object.

*3. `topgun voice check --json`.* The text on stdin, UTF-8. Exit 0 when nothing refuses:

```json
{ "ok": true, "warnings": [ { "code": "TG-VOICE-002", "term": "this mission", "rule": "plain word used as our term", "message": "…", "fix": "say \"this change\"" } ] }
```

`warnings` may be empty. TG-VOICE-002 is a warning and never a refusal. Exit 1 on a refusal:

```json
{ "ok": false, "code": "TG-VOICE-001", "term": "Goose", "rule": "call_sign", "message": "company text names our tooling: \"Goose\"", "fix": "reword, for example \"found while building the change\"", "findings": [ { "code": "TG-VOICE-001", "term": "Goose", "rule": "call_sign" } ] }
```

`code` names the first refusal. `findings` lists every one. A voice failure always carries `code` and `message`. `term` and `rule` are there for TG-VOICE-001 only. A TG-VOICE-005 refusal carries no `findings`, `term` or `rule`. Exit 2 is usage. Exit 3 when the check did not run: `ok` false, `code` TG-VOICE-005, `message` and `fix`.

*How the runner reads it.* It keeps `error.code` (or the voice `code`) as `upstreamCode`: inside TG-RUN-004 on exit 4, inside TG-RUN-003 for a TG-VOICE code, inside TG-RUN-007 otherwise. Output that is not JSON, or any other exit from `voice check`, counts as a refusal (fail closed). The runner refuses a `person` verb itself, before it calls `topgun`.
