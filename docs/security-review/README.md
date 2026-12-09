# Security review history

Three independent reviews attacked this code; none of the reviewers wrote it. Their reports, their probes and the
responses are kept here as written (repository-relative paths aside), because an honest record of what was
found and how it was fixed is worth more than a claim that the code is safe.

| File | What it is |
|---|---|
| `REVIEW.md` | First review (commit 8b2ecf4): verdict NOT SAFE, findings F1-F11 |
| `review-probes/` | Its probes. They predate the `--workbench` to `--project` change; `review-probes-2/compat/` holds them adapted |
| `REVIEW-RESPONSE.md` | Each F finding mapped to its fix commit and the test that proves it |
| `REVIEW-2.md` | Second review (commit 750f576): verdict SAFE TO TRY WITH FIXES, new findings N1-N3 |
| `review-probes-2/` | Its probes |
| `REVIEW-2-RESPONSE.md` | Each N1-N3 finding mapped to its fix commit and test |
| `REVIEW-3.md` | Third review (commit 7936ea0), schema area only: N1-N3 hold; new findings N4-N6. Reconstructed from the reviewer's report (its probes were deleted) |
| `REVIEW-3-RESPONSE.md` | Each N4-N6 finding, how it was closed, and the tests built from the reviewer's inputs |

Run a probe from its own folder, for example:

```sh
cd docs/security-review/review-probes-2 && node harness.js b5b.js
```

Every finding also has a maintained test in `test/` (named in the responses); those run with `npm test`.
