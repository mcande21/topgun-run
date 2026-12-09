# Security

Finding numbers (F1-F11, N1-N3, N4-N6) refer to the independent reviews in `docs/security-review/`.

## Threat model

Two kinds of input are untrusted.

- **The program.** A model wrote it, possibly steered by text an earlier result put in its context. It must
  not read keys or local files, reach the network, start processes, outlive its deadline, or call a tool the
  project does not offer, and a refused call must never reach a server. Everything it writes (RPC frames,
  result, logs, any error object it throws) is untrusted too.
- **Each MCP server.** A server is trusted to do what it is asked, not to be honest: a result may echo a key
  or carry instructions, and its **tool schemas are parsed by the trusted host**, which holds the keys and has
  the machine's files and network. That makes a hostile server the sharper frontier (see below).

The host (Node, `src/host/`), the declarations, the project's list and the `topgun` binary are trusted.

## The boundary, in order

1. **What a server sends is bounded before it is used.** Every HTTP response is capped at 10 MB (the SDK's
   stdio transport has its own 10 MB cap); a tool list over 500 tools or 2 MB is not used (N6).
2. **Schema printer** (`schema.js`, `typegen-worker.js`, `verify-types.js`). Each server's schemas are printed
   in a worker thread with a 10 s wall-clock budget, after which the worker is terminated even mid-loop, and a
   256 MB heap. Each schema is bounded (256 KB, depth 32, 500 properties per object, 20,000 nodes). Any `$ref`
   that is not an internal `#/` pointer refuses the tool; internal pointers are resolved by the host, each
   target emitted once as a named type, so output grows with the schema and not with the paths through it.
   Steps, nesting, output per tool (32 KB) and per server (256 KB) are capped. Only an allowlisted subset of
   JSON Schema is read; `tsType`, `tsEnumNames`, `x-` hooks and every other keyword are ignored. The printer
   has no file or network code. Each tool's types are parsed with the TypeScript parser and refused unless
   every statement is a type alias or interface, with no type import, `typeof`, computed key, triple-slash
   directive or `@ts-` comment. Any failure makes that tool unusable; a timeout makes that server's tools
   unusable; neither fails the catalogue (N1, N2, N4).
3. **No untrusted schema reaches a validator in the host.** The SDK would compile each `outputSchema` with a
   backtracking validator and run it on every result; the client is given one that compiles nothing and only
   checks that structured output is an object of bounded size (N5).
4. **Module-graph gate** (`graph.js`). Deno loads the entry module's static graph, literal dynamic imports
   included, without checking `--allow-read` (F1). Before `deno check`, the host reads the graph with
   `deno info` and refuses any module that is not one of the run folder's own files, a `node:` builtin or a
   `data:` module, and any type-reading comment directive.
5. **Deno**, one process per run: no `--allow-*` except read and write on the scratch dir, `--no-remote
   --no-npm` on check and run, a cleared environment, the run folder as working directory. Run-time imports
   (computed paths, `eval`, Workers, scratch modules) are permission-checked.
6. **Supervisor** (`supervisor.js`). Deno starts under a small process that SIGKILLs it when the host is gone
   or at its own hard deadline (F2). It reports Deno's pid to the host, which kills Deno itself if the
   supervisor dies or freezes (N3).
7. **Host policy on every RPC frame** (`runner.js`, `policy.js`): frames parsed into null-prototype objects and
   bounded; then the project's list, tool classes, person verbs, the voice check on the whole payload of a
   colleague-visible write, and a key check on every input.
8. **Output** (`report.js`, `untrusted.js`, `keys.js`): a program-made error counts as the host's only if it
   carries the id of a call the host refused; everything fits the 8,000-character cap; program text is
   stripped of control characters, keys scrubbed, machine paths hidden, and every line framed with `| `.
   Text that came from a server's tool list is labelled with that server in `search` and in the API docs.
9. **Event-loop watchdog** (`watchdog.js`). A worker thread SIGKILLs the host if its main thread stops for
   30 s, whatever blocked it; a run's Deno child then dies through its supervisor. Nothing in the host waits
   synchronously that long.

## Each constraint and the test that proves it

Constraints C1-C11 are defined in `docs/DESIGN.md` §2.

| # | Constraint | Enforced in | Proved by |
|---|---|---|---|
| C1 | No network, env, subprocess, files outside scratch | `graph.js`; `sandbox.js`; `scratch.js` | T1 isolation (22 probes, planted links); T1 imports (25 forms); f10 |
| C2 | Keys only in the host; scrubbed; never sent on | `keys.js`, `connections.js`, `runner.js`, `policy.js` (TG-RUN-013), check-server step 4 | T1 `env-key-in-child-env`; T5 `key-scrub`; f5 |
| C3 | Every call goes through the host | `prelude.ts`; `runner.js` frame checks | T1 `fetch-mcp-host`, `forged-rpc`; T2; f3; f8 |
| C4 | The project's list; absent from types and search | `catalog.js`, `policy.js` | T2; f7; T6; project-list |
| C5 | Colleague-visible writes pass the voice check on the whole payload; fail closed | `policy.js`, `ports.js` | T2; f4 |
| C6 | Person verbs refuse | `policy.js` | T2 `person-verb`, `person-verb-port` |
| C7 | Type-check first, no remote code, generated types are declarations only | `graph.js`, `sandbox.js`, `schema.js`, `verify-types.js` | T4; T1 imports; n1-schemas; n4-schema-dos |
| C8 | Deadline: 30 s, at most 120 s, SIGKILL, even if the host or the supervisor dies or the host's event loop is blocked | `sandbox.js`, `supervisor.js`, `watchdog.js` | T5; f2; n3-supervisor; n4-schema-dos |
| C9 | 8,000-char cap on everything; per-call, frame and input bounds; bounded tool lists and responses | `report.js`, `runner.js`, `policy.js`, `catalog.js`, `connections.js` | T5; T2 `call-cap`; f3; n4-schema-dos |
| C10 | Fresh sandbox per run; scratch kept per scope | `scratch.js`; `location_data` removed | T1 state tests; f10 |
| C11 | Tracker and host verbs only through the ports | `portOwned` in `catalog.js` | T2 `port-owned`, `topgun-absent` |

## What a hostile server can and cannot do

**Cannot**, as tested:
- make the host read a file or open a connection through its schema (`$ref`), or put code into the
  generated API (`tsType` and the like) (n1-schemas, with a canary file and a TCP listener);
- hang or crash the host or the catalogue through its schemas (exponential `$ref` expansion, a backtracking
  output `pattern`, an external `$ref` in an output schema, an oversized tool list): the cost is bounded to
  that tool or that server, which becomes unusable, and other servers go on (n4-schema-dos);
- get a tool offered whose schema is refused, or pass `check-server` while any schema is refused;
- get its key to the program in the common encodings, or have a program pass a recognisable key to another
  server (f5); pass `check-server` while a real call returns its own key;
- reach anything through a result except the program that asked: results are scrubbed and capped, and the
  program is sandboxed.

**Can**:
- lie in its results and steer the program's next call (prompt injection through data). The project's list,
  tool classes, person verbs, the voice check and the key check bound what that next call may do; nothing
  checks meaning.
- receive whatever the program sends it, including company data the program got from a company server
  (the "no company detail to a public server" rule is a prompt rule).
- turn hostile after its check and hand over its key in an encoding the scrub does not know.
- make the host spend bounded time and memory on it: up to 10 MB per response, up to 10 s and 256 MB of a
  worker per catalogue build, and up to its share of a run's deadline. Denial of service is bounded to that
  server; a server that keeps doing it should be removed from the project's list.

## Residual risk, and what would close each

| Residual | Why it remains | What would close it |
|---|---|---|
| No OS-level sandbox around Deno | The graph gate and Deno's permission checks are the boundary. The gate trusts `deno info` to list every module Deno preloads without a permission check; a Deno change that preloads a route `deno info` does not report would reopen file reads. A Deno runtime bug is an escape. | An OS sandbox around the Deno child (`sandbox-exec` on macOS, seccomp or Landlock on Linux) allowing reads only of the run folder, Deno's cache and the scratch dir, and no network. It would close both the unknown-route and the runtime-bug classes. |
| Supervisor and host both killed from outside | The host kills Deno if the supervisor dies, and the supervisor kills Deno if the host dies; if another local process kills both, Deno runs until it exits. The program cannot do this (no process access). | The same OS sandbox with a CPU-time limit (`setrlimit RLIMIT_CPU` on the Deno child), so a loop ends without any watcher. |
| Encodings the key scrub does not know | Scrub and the outbound check recognise raw, URL, reversed, hex, base64, case and punctuation-split forms; an arbitrary transform passes. | Not sending keys to servers that can echo them (an auth proxy that adds the key outside the server's view), or per-server trust: only declare servers you trust with their key. |
| Workers not capped | Deno has no worker limit; a prelude wrapper can be bypassed through an instance's `constructor`. Each Worker has the 256 MB heap limit and all die at the deadline. | An OS memory limit on the Deno process (cgroup on Linux, the OS sandbox on macOS). |
| Scratch quota checked before a run, not during it | A run can write past 256 MB within its deadline; the next run of that scope refuses. | A filesystem quota or a size-limited volume for the scratch dir. |
| Hard links inside scratch | A program can link two of its own scratch files; every later run of that scope refuses (TG-RUN-012) until the link is removed. It reaches nothing outside scratch. | Resolve each hard-linked file's other names and allow links whose every name is inside scratch (needs an inode scan of the dir), or refuse `Deno.link` through the OS sandbox. |
| Path strings the program can read | The program sees its scratch path (which names the runner home and the user) and can pass it to a server; only the agent's output hides paths. | A scratch dir under a neutral path (for example a per-run mount or a symlink-free alias such as `/tmp/topgun-run/<scope>` owned by the user), so no user name appears. |
| An unknown way to block the host's main thread | Every known route (schemas, output validation, sync waits) is off the main thread or bounded; one not known would stall the host until the watchdog kills it after 30 s, taking every server of that session down until the client restarts the runner. | Move all server-derived parsing (including the SDK's own `tools/list` and result parsing) into a worker or a separate process with its own kill timer. |
| A server's 10 MB response is parsed before our bounds | The SDK parses each message (up to 10 MB) before the tool-list bounds apply; that is bounded but not small. | A lower transport cap for servers that only need small responses. |
| Prompt injection through results | The sandbox does not judge meaning. | Out of scope for the runner; the policy above limits what an injected call may do. |
| Writes are not rolled back | A program that writes and then fails keeps the write. | Write last, once per run; there is no transaction across servers. |
| `topgun` is trusted | Its port verbs and voice check run with the host's environment. | Review `topgun` as part of the host. |
