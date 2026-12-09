# Response to the third review (`REVIEW-3.md`, schema area)

Same method: a failing test built from the reviewer's inputs first, then the fix, then the test passing, with
no probe weakened. All fixes are in commit `2f83cc9`; the tests are `test/tasks/n4-schema-dos.test.js`
(14 tests) and two changed expectations in `test/tasks/n1-schemas.test.js`. Final state: `npm test` 165 of
165 pass offline.

**Before the fix**, the new test file did not finish: it timed out after 120 s, blocked in the 6-wide
expansion alone (the reproduction of N4's hang).

| Finding | How it was closed | Test |
|---|---|---|
| N4 exponential `$ref` expansion | Every `$ref` target is a named type, emitted once and referenced by name, so output grows with the schema: the 6-wide, 8-wide and anyOf-16 schemas now print 0.6 to 2.3 KB of types in about 200 ms and are offered. Targets are identified by the object a pointer resolves to (`/0` = `/00` = `/000`). A pure alias cycle prints `unknown`; recursion through an object is written by name. Caps: 20,000 steps, nesting 200, 32 KB per tool, 256 KB per server. Printing runs in a worker per server with a 10 s budget and a 256 MB heap; any error makes that tool unusable, a timeout that server; the catalogue never fails. | n4 expansion (4 shapes, each with a second tool still offered), oversized tool, per-server budget, check-server on the hostile server |
| N5 backtracking `pattern` and external `$ref` in `outputSchema` | The MCP client gets a validator that compiles nothing; structured output is only checked to be an object under 2 MB (`DECISIONS.md` #46, from the SDK's `Client` source at 1.32.2: `options.jsonSchemaValidator`, used in `cacheToolMetadata` and `callTool`). A watchdog thread SIGKILLs the host if its main thread stops for 30 s, whatever blocked it; `deno check` became asynchronous and the keychain read bounded, so a healthy host never trips it. | n4 backtracking pattern at run time (result in about 1 s, was over 60 s), check-server on an external output `$ref` (exit 1, step 3 names the tool, was exit 2), the watchdog killing a blocked process |
| N6 attribution | Each tool's description in `search` and the API docs starts with `(from server <name>)`. | n4 attribution |
| N6 tool-list bounds | 500 tools and 2 MB of definitions for every transport; every HTTP response capped at 10 MB through the transport's `fetch`. | n4 count bound over HTTP; n4 a 12 MB `tools/list` over HTTP (refused, other servers fine) |
| N6 `verifyTypes` | Also refuses triple-slash directives, `@ts-` comments and computed keys; the printer neutralises `@ts-` and `///` in server text so such a description still yields a usable tool. | n4 verifyTypes; n4 neutralised description |

The two changed expectations in `n1-schemas` follow from the named-type design: internal refs now print as
named types (`EvilTInput_D1 = string`) and a recursive ref as a recursive named type; the test still proves the
host resolves them and that recursion terminates, and adds the pure alias cycle. All generated shapes were
also checked to pass `deno check`.

**Live check** (`npm run test:live`, after the fix): the three T6 per-server checks passed, including step 3
(the new printer and `deno check`) for Context7, AWS Knowledge and Exa. The three live T3 tests then failed:
every one calls Context7, and its anonymous monthly quota ran out during the run ("Monthly quota exceeded").
That is an external limit, not a regression. They need a Context7 key, or a run after the quota resets.

## Not fully closed

- **The watchdog bounds a hang but takes the host down.** An unknown way to block the main thread would end
  the whole runner process after 30 s (every server of that session) until the client restarts it. Moving all
  server-derived parsing, the SDK's included, out of the main thread would make it per server.
- **A 10 MB message is parsed before the tool-list bounds apply.** Bounded, not small.
- Everything listed as residual in `SECURITY.md` (no OS-level sandbox around Deno, and the rest) is unchanged.
