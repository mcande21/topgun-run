# Tasks

Each task ends with `npm test` passing, and names the criterion of TG-279 it covers.

## 1. Port calls run in the mission's worktree (AC2)

- [x] 1.1 AC2 · seam: the mission lookup in `src/host/` (scope, else the latest mission of the launch's load record, else none; worktree from `topgun worktree list --json`, checked and cached). Add `worktree list` and a test-only `host whereami` verb (prints its working folder and `--project`) to `test/fake-topgun/topgun`. Tests: scope names a mission → the worktree; scope names none and the load record names one → that worktree; unreadable record or no worktree → the start folder. Check: `npm test`
- [x] 1.2 AC2 · seam: `callPort` and `voiceCheck` in `src/host/ports.js` take the working folder, and `callPort` passes `--project <project>` (`voice check` has no such flag; the CLI takes the project from the folder's origin); the broker in `src/host/runner.js` gives them the lookup's result. Test: a `run` that calls `host.whereami` prints the worktree and the session's project, also when the input holds a `project` field. Check: `npm test`

## 2. Tracker and host offered in every project (AC1)

- [ ] 2.1 AC1 · seam: `loadProject` in `src/host/config.js` adds `tracker` and `host` with tools `"*"` when the list does not name them, without writing the file. Tests: a list naming only `context7` → `search` lists typed tracker and host verbs and the file is byte-identical; a list naming `tracker` with `["read"]` → only `tracker.read` of the tracker verbs. Check: `npm test`

## 3. The catalogue follows the CLI binary (AC4)

- [ ] 3.1 AC4 · seam: `inputsHash` in `src/host/catalog.js` takes the resolved path, size and modification time of the `topgun` binary. Test: build the catalogue with a copy of the fake CLI, replace the copy with one whose schema has an extra tracker verb, and `search` lists the new verb. Check: `npm test`

## 4. Result cap and person verbs (AC5)

- [ ] 4.1 AC5 · seam: the port branch of the broker in `src/host/runner.js` refuses a result over `limits.maxResultBytes` with `TG-RUN-009`, naming the size and the cap. Add a fake verb that returns a result over the cap. Test: the program gets `TG-RUN-009` and no part of the result. Check: `npm test`
- [ ] 4.2 AC5 · seam: the person fix line in `src/host/policy.js` names the command with `--project`. Test: `host.cr_merge` is refused with `TG-RUN-004`, the fake CLI's log shows no port call, and the fix line holds the project. Check: `npm test`

## 5. The run report names each write (AC3)

- [ ] 5.1 AC3 · seam: the report in `src/host/report.js`, fed the class and target of each sent call from the broker in `src/host/runner.js`. Tests: `tracker.read`, `tracker.set_state` and `tracker.comment` on one key → exactly two `write` lines naming the verb and the key; reads only → no `write` line; a refused person verb → no `write` line; the body stays inside the output cap. Check: `npm test`

## 6. Documentation

- [ ] 6.1 AC1, AC2, AC3, AC4, AC5 · wiring: `docs/DESIGN.md` §11 prose and `README.md` say that tracker and host are offered by default, where a port call runs, the `write` lines, the binary in the cache key and its same-size limit. Check: `npm test`
- [ ] 6.2 AC4 · wiring: copy the new "For the runner" block of the `topgun` specification (https://github.com/mcande21/topgun/issues/280) into the JSON contract block of `docs/DESIGN.md` §11, word for word. Needs that block merged in `topgun` first. Check: `diff` of the two blocks, extracted from `docs/DESIGN.md` and the `topgun` repo's `docs/spec/RUST-CRATE.md`, prints nothing
