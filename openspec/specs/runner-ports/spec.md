# runner-ports Specification

## Purpose

How the runner offers the `topgun` CLI's tracker and host ports to a program: which projects see them, the project and working folder each port call runs with, the cap on a port result, and how each write shows in the run report.

## Requirements

### Requirement: Port namespaces are offered by default

The runner SHALL offer the `tracker` and `host` port namespaces in every project whose list does not name them, with every verb of the CLI's schema subject to the usual class rules. The runner SHALL NOT rewrite the project's list to do this. A project list that names a port namespace SHALL keep control of it: its tool patterns narrow the verbs, and an empty list of tools offers none.

#### Scenario: A list written before this change

- **WHEN** a project's list names only `context7`, and `topgun` is available
- **THEN** `search` lists the typed `tracker` and `host` verbs, and the list file on disk is unchanged

#### Scenario: A list that narrows a port

- **WHEN** a project's list names `tracker` with tools `["read"]`
- **THEN** `search` lists `tracker.read` and no other tracker verb, and still lists the `host` verbs

### Requirement: Port calls run in the session's project and the mission's worktree

Each port call SHALL run with `--project <project of the session>`, and each port call and each voice check SHALL run with the worktree of the session's mission as its working folder. The voice check takes no `--project`: the CLI takes the project from the origin of its working folder. The program SHALL NOT be able to set the project, the mission or the working folder.

#### Scenario: A program tries to pick the project

- **WHEN** a program passes a `project` field in a port call's input
- **THEN** the call still runs with the session's project

### Requirement: The host finds the session's mission

The host SHALL take the mission from its `--scope` when the scope names a mission, else from the mission of the latest load of the session's launch. When no mission or no worktree is found, a port call SHALL run in the runner's own start folder, as it does today.

#### Scenario: A session started inside the worktree

- **WHEN** the runner was started with `--scope` naming a mission that has a worktree, and a program calls a port verb that prints its working folder and project
- **THEN** the printed folder is that worktree and the printed project is the session's project

#### Scenario: A session that entered the worktree after start

- **WHEN** the runner's scope names no mission, and the session's launch has since loaded a mission that has a worktree
- **THEN** the port call runs in that worktree

#### Scenario: No mission found

- **WHEN** the scope names no mission and the launch's load record is missing or names none
- **THEN** the port call runs in the runner's start folder

### Requirement: The run report names each write

The run report SHALL hold one `write` line for each call of class `write` or `colleague-write` that passed the host's checks and was sent, naming the class, the verb and its target (the input's ticket key, merge request id or branch, when present) and the call's outcome. Calls of class `read`, and calls the host refused before sending, SHALL add no `write` line. The lines SHALL fit inside the output cap.

#### Scenario: Two writes and a read

- **WHEN** a run calls `tracker.read`, then `tracker.set_state` and `tracker.comment` on one ticket
- **THEN** the report holds exactly two `write` lines, one naming `tracker.set_state` and the key, one naming `tracker.comment` and the key

#### Scenario: Only reads

- **WHEN** a run calls only read-class verbs
- **THEN** the report holds no `write` line

### Requirement: The catalogue follows the CLI binary

The runner SHALL rebuild a project's catalogue when the `topgun` binary it calls changes (another file, size or modification time at the resolved path), with no cache cleared by hand.

#### Scenario: A verb added to the CLI's schema

- **WHEN** the catalogue was built, and then the `topgun` binary at the same path is replaced by one whose schema has one more tracker verb
- **THEN** the next `search` lists the new verb

### Requirement: Port results are capped and person verbs stay refused

A port result larger than the project's per-call result cap (default 2,000,000 bytes) SHALL be refused with `TG-RUN-009`, naming the size and the cap, and SHALL NOT reach the program. Person-class verbs SHALL stay refused with `TG-RUN-004` before any call is sent, and the fix line SHALL name the command, with the project, that the person runs.

#### Scenario: An oversized result

- **WHEN** a port verb returns more than the result cap
- **THEN** the call fails with `TG-RUN-009`, and the error names the size and the cap

#### Scenario: A person verb

- **WHEN** a program calls `host.cr_merge`
- **THEN** the call is refused with `TG-RUN-004`, no port call is made, and the fix line names the command with the project
