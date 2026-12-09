# Third independent review: the schema area of topgun-run (commit 7936ea0)

> **Reconstructed.** The reviewer deleted its probe files and reported its findings in a message; this file
> is written from that report. The numbers below are the reviewer's measurements, not re-run here, except
> where `REVIEW-3-RESPONSE.md` says the reproduction was re-run before the fix. Finding numbers continue the
> second review's (N4-N6).

## Scope and verdict

Only the handling of server schemas was checked. **N1 and N2 hold**: about 300 hostile schemas opened no
file, made no connection, and put only type declarations into `types.ts`. **N3 holds** as documented. Two new
ways were found for a hostile declared server to hang or crash the trusted host, and three smaller issues.

## N4 — Exponential expansion of internal `$ref` in the schema printer (`src/host/schema.js`)

The printer had no limit on output size or on print steps, and inlined every internal reference.

- `$defs` D0 to D7, each an object with B properties that all `$ref` the next (`#/$defs/D<i+1>`): about 2 KB
  of schema.
  - B = 6: accepted; `types.ts` 72 MB, `catalog.json` 78 MB; every `search` about 9 s.
  - B = 8: `check-server` crashed with "Invalid string length", a `RangeError`, not `SchemaRejected`, so
    `generate()` threw and the whole project's catalogue failed, not only that tool.
- Each D_i as an `anyOf` of 16 refs to D_i+1: the printer ran past 90 s.
- Spelling one array slot as `/0`, `/00`, `/000` got past the cycle check.

Asked for: cap total print steps and output size per tool and per server; canonicalise JSON pointers before
the cycle and memo check; emit a named type once and reference it; treat any error from the printer as "this
tool is unusable", never as a failure of the catalogue; a wall-clock budget on type generation per server.

## N5 — Regular-expression blow-up in the host through `outputSchema`

The MCP SDK compiles every listed `outputSchema` with its own validator and validates results in the host,
before any of the runner's bounds.

- Output schema `{"type":"object","properties":{"s":{"type":"string","pattern":"^(a|a)*$"}}}` and a result
  with `s` = 34 × `a` followed by `b`: `check-server` passed; `run --timeout 5000` froze the host for over 60 s
  (its own timer cannot fire while the event loop is blocked). 26 characters took 3.4 s, doubling per
  character.
- An external `$ref` in an `outputSchema` made `check-server` exit 2 with the validator's raw error (nothing
  was fetched).

Asked for: no untrusted schema reaching a backtracking validator in the host (a validator that compiles no
`pattern` or `format`, or a no-op validator, or stripping keywords before the client sees them; decide from
the SDK's source); and a hard wall-clock bound on check-server, catalogue building and result handling that
does not depend on the host's event loop.

## N6 — Smaller issues

- Schema-derived text in `search` output was capped and framed but not attributed to the server it came from.
- The stdio transport's 10 MB message limit happened to stop a 50 MB schema and 100,000 tools; there was no
  bound of the runner's own on tool-list size and count, and none at all over HTTP.
- `verifyTypes` let triple-slash directives, `@ts-nocheck` and computed keys through. The printer could not
  emit them, but nothing stopped a future change from doing so.
