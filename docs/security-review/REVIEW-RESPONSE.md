# Response to the independent review (`REVIEW.md`, commit 8b2ecf4)

Each finding was first turned into a failing test from the reviewer's probe, then fixed, then shown
passing. "Before" is the test count that failed on the code before the fix. Final state: `npm test`
138 of 138 pass offline (about 45 s, no process left behind); `npm run test:live` 6 pass, 1 skip
(mcp-atlassian, no token).

## Finding to commit to test

| Finding | Commit | Test that proves the fix | Before |
|---|---|---|---|
| F1 Critical: a literal `import()` reads files outside scratch | `0b8324a` | `test/probes/t1-imports.test.js` (25 import forms: static and dynamic JSON, TS, JS; `text` and `bytes` attributes; `export … from`; WASM; extensionless and `.env` files; `/etc/hosts`; a declaration; `..` paths; a `data:` module importing a file; `/// <reference path>`; `// @ts-types`; `fetch` and `Deno.readTextFile` on `file:` URLs; `import.meta.resolve`; `eval`; a scratch module importing outside; a `deno.json` in scratch; a literal scratch path) | 15 of 26 failed |
| F2 High: a Deno child outlives the host | `6dcc002` | `test/tasks/f2-orphan.test.js` (host SIGKILL, SIGTERM, SIGINT; MCP client disconnect; no Deno process and no run folder left) | 4 of 4 failed |
| F3 High: a forged ToolError bypasses the cap; huge names flood the report line | `b8bb39a` | `test/tasks/f3-protocol.test.js` (forged error, 200 KB error, 300 KB server names, `--json` with a 20 MB result, `--json` logs and error, RPC field bounds) | 10 of 11 failed (all F3, F6, F8, F9, F10 protocol tests) |
| F4 High: the voice check never sees object keys | `6bc8d2f` | `test/tasks/f4-voice.test.js` (key, nested key, array, split fields, zero-width space, port write's key) | 5 of 7 failed |
| F5 High: an echoed key leaks in other encodings and is sent on | `7daea68` | `test/tasks/f5-keys.test.js` (8 encodings, decode-and-return, error texts, outbound refusal TG-RUN-013, check-server refuses an echoing server) | 5 of 5 failed |
| F6 Medium: a forged DONE crashes `execute()`, no runs.jsonl line | `b8bb39a` | `f3-protocol` "F6 forged DONE", "F6 a host failure inside a run" | in the 10 above |
| F7 Medium: a tool named `toString` is offered unclassed | `d39ddee` | `test/tasks/f7-prototype-names.test.js` (`refusal()`, search, forged call) | 3 of 3 failed |
| F8 Medium: prototype pollution of the host | `b8bb39a` | `f3-protocol` "F8 a forged call naming __proto__" (in process) | in the 10 above |
| F9 Medium: fake sections and escape codes reach the agent | `b8bb39a` | `f3-protocol` "F9 fake sections and escape codes" | in the 10 above |
| F10 Medium: 100,000 forged calls make an 11 MB log line | `b8bb39a` | `f3-protocol` "F10 100,000 forged calls" (stopped at 2x the call cap; log line under 64 KB) | in the 10 above |
| F10 Medium: no cap on scratch disk; Deno storage grows | `fc959e1` | `test/tasks/f10-resources.test.js` (size quota, entry quota, `location_data` removed) | 4 of 4 failed (three F10, one F11) |
| F10 Medium: no cap on Workers | `b9f1443` (documented) | not capped; see below | n/a |
| F11 Low: `--json` ignores the cap; `process.exit` cuts piped output | `b8bb39a` | `f3-protocol` "--json: a 20 MB result gives bounded, valid JSON" | in the 10 above |
| F11 Low: the program can chmod scratch 0777 | `fc959e1` | `f10-resources` "F11 … finds it 0700 again" | in the 4 above |
| F11 Low: the child inherits the host's cwd; host paths visible | `0b8324a`, `b8bb39a` | cwd is the run folder; paths shown as `<home>`, `<tmp>`, `~` (checked in `t1-imports`) | |
| F11 Low: `findLinks` is an unbounded sync walk | `fc959e1` | the walk stops at 20,000 entries (`f10-resources` entry quota) | |
| F11 Low: MCP `timeoutMs` not validated | `b8bb39a` | integer 1 to 120,000, else a clean error | |

**Weak tests the review named**, now covered: file-read probes that try `import()` (`t1-imports`); the
scrub test over encodings (`f5-keys`); the cap test over the error section, the report line and `--json`
(`f3-protocol`); a "no process left" test that kills the host (`f2-orphan`); leaked terms in keys
(`f4-voice`); a forged result line (`f3-protocol` F6); T1 `hardlink-planted` now asserts a content marker
(`e28be26`). Literal-import probes in T1 now expect the gate's refusal; their computed forms still prove
`--no-remote` and `--no-npm` at run time (DECISIONS #31).

**One list of servers per project** (Context7 by default, `--project` replaces `--workbench`): `3cfaa35`,
proved by `test/tasks/project-list.test.js`. Docs: `b9f1443`. Test setup no longer leaks a temp home when a
check fails: `873e380`.

## Not fully closed

- **F1, residual.** The gate trusts that `deno info` lists every module Deno will preload without a
  permission check. Every route the review named is tested and refused, but a module-loading route that
  `deno info` does not report (now or in a later Deno) would reopen the class. Only an OS fence around Deno
  (out of scope for this version, `docs/DESIGN.md` §9) closes it for certain. Risk: a file read outside scratch on a Deno change.
- **F5, residual.** The scrub knows the common encodings and withholds any string where a key is still
  recognisable, and every outbound call is checked. A server that hands over its key in a transform the
  host does not know, after passing its check, can get it to the program, and the program can re-encode it
  past the outbound check. Risk: exfiltration through a hostile server plus an unknown encoding.
- **F10, Workers.** Not capped. Deno has no flag for it, and a wrapper in the prelude can be bypassed (an
  instance's `constructor` is the original). Each Worker has the 256 MB heap limit and all die at the
  deadline (at most 120 s). Risk: memory pressure on the machine for up to two minutes.
- **F10, disk.** Quotas are checked before each run, not during it; one run can write past 256 MB within
  its deadline. Risk: disk use until the next run of that scope refuses.
- **F11, hard link inside scratch.** A program can still make a hard link between two scratch files, which
  makes its own scope refuse (TG-RUN-012) until removed. It reaches nothing outside scratch.
- **F11, host details.** The program still sees the scratch path (which names the home and user) and can
  pass it to a server; the agent's output hides these paths.
- **F4, input schemas.** Calls are not validated against the tool's `inputSchema` (the reviewer's "better"
  option); the voice check sees every key and value instead. Whether a term in an unusual shape counts as a
  leak is the voice check's call.

`REVIEW.md` and `review-probes/` are the first reviewer's report and probes, kept as written apart from
repository-relative paths; the probes still use `--workbench`, which the project-list change removed (the
second review's `review-probes-2/compat/` holds them adapted). The tests above are the maintained form of
each probe.
