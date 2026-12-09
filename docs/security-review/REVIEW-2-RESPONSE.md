# Response to the second independent review (`REVIEW-2.md`, commit 750f576)

Same method as the first round: each finding turned into a failing test from the reviewer's probe, then
fixed, then shown passing, with no probe weakened. Final state: `npm test` 151 of 151 pass offline (about 60 s, no process left behind).

## Finding to commit to test

| Finding | Commit | Test that proves the fix | Before the fix |
|---|---|---|---|
| N1 High: a server schema's `$ref` makes the host read files and fetch URLs | `caaec00` | `test/tasks/n1-schemas.test.js`: five external `$ref` forms (file pointer, whole file, `file:` URL, `http:` URL, relative path), each with a canary file and a TCP listener proving nothing was read or fetched; internal and recursive refs; size, depth and width bounds; `check-server` on a hostile server (`test/stub/evil-schema-server.js`) | The reviewer's `b1b-ref-read.mjs` on the old code: the canary value came back through a JSON pointer, and `hostFetchedUrl: true`. The new test file could not load against the old generator (no `verifyTypes`). |
| N2 Medium: `tsType` (and similar) injects code into `api.ts` | `caaec00` | `n1-schemas`: six injection routes (`tsType`, `tsEnumNames`, `x-` hooks, hostile property names, titles and descriptions, a `const`) and `verifyTypes` refusing seven kinds of non-declaration | The reviewer's `b4-typegen-inject.mjs` on the old code: `tsType INJECTED` |
| N3 Low: killing the supervisor orphans Deno | `eb22a4f` | `test/tasks/n3-supervisor.test.js`: supervisor SIGKILL mid-run (no Deno 1.5 s later), supervisor SIGSTOP (Deno killed at the deadline, TG-RUN-005) | SIGKILL: Deno left running; SIGSTOP: the run never returned (the host waited on the frozen supervisor) |
| Residuals: hard links inside scratch; path strings the program can read | `b506b35` | stated in `SECURITY.md` with what would close each | n/a |

## The type generator decision

`json-schema-to-typescript` was removed rather than configured. Its `$ref` resolution (files and URLs) and
its verbatim keywords (`tsType`) are holes when it runs in the trusted host on untrusted input, and turning
them off would leave a large dependency whose escape routes would need tracking with every release. MCP tool
schemas use a small subset of JSON Schema, which an in-house printer (`src/host/schema.js`, about 140 lines)
covers with no file or network code at all. Generated types go to a type-only `types.ts`, checked with the
TypeScript parser to contain nothing but type declarations. `typescript` (already pinned) became a runtime
dependency for that parser; the dependency tree shrank (77 MB to 52 MB of `node_modules`). Details:
`DECISIONS.md` #40 to #42.

## Not fully closed

- **No OS-level sandbox around Deno.** Unchanged from the first review: the module-graph gate trusts
  `deno info`, and Deno's permission checks are the boundary. `SECURITY.md` says what would close it.
- **Supervisor and host both killed from outside.** The host covers the supervisor and the supervisor covers
  the host; another local process killing both leaves Deno running until it exits. The program cannot do it.
  A CPU-time limit on the Deno process would close it.
- **`tools/list` size.** Each schema is bounded, but the server's whole `tools/list` response is read by the
  MCP SDK before any bound applies, so a hostile server can make the host use memory at check time.
- **Hard links inside scratch, path strings, Workers, quotas during a run, unknown key encodings**: as in the
  first response; each is in `SECURITY.md` with what would close it.
