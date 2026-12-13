# Design

## Context

See proposal.md for why. Current state, from the code at `ae4dd15`:

- `src/host/config.js:6` names the port namespaces. `loadProject` writes a default list naming only `context7` when none exists (`:79`, `:91-94`), so every existing list names only `context7` and offers no port.
- `src/host/catalog.js:61` keys the catalogue cache on the `topgun` path string, not the binary. A new verb at the same path keeps the old catalogue.
- `src/host/ports.js:46` spawns `topgun` with no working folder, so it runs wherever the runner started. `callPort` (`:82`) passes `[ns, verb, --json]` with no `--project`. `voiceCheck` (`:104`) has no working folder either, and the CLI picks the voice rules from the `origin` of its working folder.
- `src/host/runner.js:398-401` caps MCP results at `limits.maxResultBytes`. The port branch (`:364-378`) has no cap.
- The launch starts the runner with `--project <p>` and `--scope <id>`. The scope names the mission only when the session started inside the mission's worktree. A session that starts at the repo root and enters the worktree later keeps a scope that names no mission.
- The CLI records each load of a launch, with its mission, in `$TOPGUN_HOME/state/<project>/loads/<TOPGUN_LAUNCH_ID>.json`. The runner inherits `TOPGUN_LAUNCH_ID` from the session. `topgun worktree list --json` maps a mission to its worktree.

## Goals / Non-Goals

**Goals:**
- The host alone fixes the project and the working folder of every port call.
- A session that entered its worktree after start gets the worktree too.

**Non-Goals:**
- Namespaces beyond `tracker` and `host`, even when the CLI's schema offers more. A later change adds them.
- Any edit of the JSON contract block of `docs/DESIGN.md` §11 other than copying the `topgun` specification's new block word for word. Its golden test lives in the `topgun` repo.
- Moving port calls to the new `topgun api <ns> <verb>` entry. The `tracker` and `host` routes stay in the contract.

## Decisions

### Where the mission comes from (the one open choice)

```mermaid
flowchart LR
  P[program: tracker.comment] --> H[host broker]
  H --> S{--scope names a mission?}
  S -- yes --> W[topgun worktree list --json]
  S -- no --> L[loads of TOPGUN_LAUNCH_ID: latest mission]
  L -- found --> W
  L -- none --> F[runner start folder, as today]
  W -- worktree --> C[topgun tracker comment --project p, cwd = worktree]
  W -- none --> F
```

**Option A: the scope only.** The mission is `--scope` when `topgun worktree list --json` knows it, else there is no mission and the call runs in the start folder.
- For: one input the launch already passes; no read of another tool's state.
- Against: a session that started at the repo root and entered the worktree later (a common path) runs every port call in the main checkout. Commits are not at stake, but the voice rules and any CLI check that reads the branch see the wrong folder, and the call fails or reads the wrong mission.

**Option B (chosen): the scope, else the launch's latest mission.** As A, but when the scope names no mission, the host reads the launch's load record and takes the mission of its latest entry that names one. It reads the record on each run, so a session that switches missions follows.
- For: covers both ways a session starts; the record is written by the CLI at each load.
- Against: the runner reads a file the CLI owns. If its shape changes, the read fails. Mitigation: any read or parse failure falls back to Option A's result, and a test pins the shape the runner reads.

The worktree folder from `topgun worktree list --json` is checked before use: it must exist, be a directory, and be a worktree of a repo of the project. A mission's worktree is cached for the life of the runner process once found; a miss is not cached, so a worktree made later is found.

### Port namespaces offered by default

`loadProject` adds `tracker` and `host` with tools `"*"` to the in-memory project when its list does not name them. The file is not rewritten. Alternative: rewrite each list on load. Rejected, because a person's hand-edited list would change under them, and the change would be lost when a slot rebuild writes a fresh default.

### Catalogue cache key

The key takes the resolved path, size and modification time of the binary. Alternative: hash the output of `topgun schema --json` on every check. Rejected, because it spawns the CLI on every run even when nothing changed.

### Write lines

The broker records the class of each sent call. `report.js` renders one line per sent write: `write <class> <ns>.<verb> <target> <outcome>`. The target is the first of `key`, `id`, `source` or `branch` in the input, else `-`, with spaces shown as `_` so program text cannot pass as the outcome field. They go after the report line and before the program's output. The program's output is cut first. A project can raise `maxCalls` and lower `maxOutputChars`, and MCP tool names can be long, so the lines alone can pass the cap: then the last ones give way to one `write ... <n> more writes not shown` line.

## Risks / Trade-offs

- [The runner reads the CLI's load record] → fall back to the scope on any failure; a test pins the fields read (`loads[].mission`).
- [A stale cache entry if a worktree is removed and made again at another path] → the cached folder is checked to exist before each use, and dropped when it does not.
- [Modification time can stay the same across a rebuild on some file systems] → size and path are in the key too. A same-size, same-time rebuild still needs `topgun-run catalog` to refresh, and DESIGN.md says so.
