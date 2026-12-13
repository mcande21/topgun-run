# Proposal

## Why

Ticket: https://github.com/mcande21/topgun/issues/279

A session sees no tracker or host verbs in the runner today. Each project's runner list names only the docs server, so every tracker or merge request call goes through the shell, one call per request. The runner already knows the tracker and host ports of the `topgun` CLI. Offering them, running them in the right folder and naming each write lets a session batch these calls, and lets the owner see what a program changed.

## What Changes

- The `tracker` and `host` port namespaces are offered in every project, including a project whose runner list (`servers.json`) was written before this change and names only `context7`. The list is not rewritten. A project can still narrow or switch off a port namespace by naming it in its list.
- Each port call (and each voice check) runs with `--project <project of the session>` and with the mission's worktree as its working folder. The host finds the mission and its worktree. The program cannot choose either.
- The run report gets one `write` line for each write-class or colleague-write call that leaves the host, naming the verb and its target (ticket key, merge request id or branch). Reads add no line.
- The catalogue cache key includes the identity of the `topgun` binary (resolved path, size, modification time), so a verb added to the CLI's schema shows in `search` without clearing a cache by hand.
- A port result over the per-call result cap (2,000,000 bytes, the cap MCP results already have) is refused with `TG-RUN-009`. Person-class verbs stay refused, and their fix line names the project.

## Capabilities

### New Capabilities

- `runner-ports`: how the runner offers the CLI's port namespaces, the context each port call runs in, the size cap on port results, and how writes show in the run report.

### Modified Capabilities

None. The repo has no specs yet.

## Impact

- Code: `src/host/config.js` (default port namespaces), `src/host/catalog.js` (cache key), `src/host/ports.js` (working folder, `--project`), a new mission-to-worktree lookup in `src/host/`, `src/host/runner.js` (result cap, write log), `src/host/report.js` (write lines), `src/host/policy.js` (person fix line), `test/fake-topgun/topgun` (a test-only verb that prints its working folder and project).
- Interfaces: no new flag on `topgun-run`. The runner calls one more CLI command, `topgun worktree list --json`, to find the mission's worktree. The JSON contract block of `docs/DESIGN.md` §11 takes the new text of the "For the runner" block of the `topgun` specification (https://github.com/mcande21/topgun/issues/280), word for word, so the two repos keep one contract. The runner keeps its current `topgun tracker|host <verb> --json` calls, which the new contract keeps.
- Cost per run (guessed, not measured): one extra `topgun worktree list` call the first time a run needs the worktree of a mission, cached for the life of the runner process; one `stat` of the binary per catalogue check.
- Rollback: revert the merge. No data, file format or on-disk list changes.
