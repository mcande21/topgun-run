// TG-279 AC2: the host finds the session's mission, and with it the worktree a port call runs in:
// the scope when it names a mission, else the latest mission of the launch's load record, else the start folder.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FAKE_TOPGUN } from "../helpers.js";
import { workFolder } from "../../src/host/mission.js";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "topgun-run-mission-")));
after(() => fs.rmSync(root, { recursive: true, force: true }));

const git = (/** @type {string} */ cwd, /** @type {string[]} */ args) => execFileSync("git", args, { cwd, stdio: "pipe" });
const repo = path.join(root, "api");
fs.mkdirSync(repo);
git(repo, ["init", "-q", "-b", "main"]);
git(repo, ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "first"]);
/** A mission's worktree, as the worktree hook makes it. @param {string} mission */
const worktree = (mission) => {
  const dir = path.join(repo, ".claude", "worktrees", mission);
  git(repo, ["worktree", "add", "-q", "-b", mission, dir]);
  return dir;
};
const scoped = worktree("a-1-scoped");
const loaded = worktree("a-2-loaded");

const home = path.join(root, "home");
/** Write the load record of a launch. @param {string} launch @param {string} text */
const record = (launch, text) => {
  const dir = path.join(home, "state", "proj", "loads");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${launch}.json`), text);
};
const loads = (/** @type {object[]} */ entries) => JSON.stringify({ version: 1, loads: entries });
/** @param {{ scope: string, launch?: string, start?: string }} o */
const find = (o) => workFolder({ topgun: FAKE_TOPGUN, project: "proj", scope: o.scope, start: o.start ?? repo, env: { TOPGUN_HOME: home, TOPGUN_LAUNCH_ID: o.launch } });

test("AC2 a scope that names a mission gives that mission's worktree", async () => {
  record("l-scope", loads([{ mission: "a-2-loaded", mode: "build", workbench: "engineering" }]));
  assert.equal(await find({ scope: "a-1-scoped", launch: "l-scope" }), scoped);
});

test("AC2 a scope that names none gives the worktree of the launch's latest loaded mission", async () => {
  record("l-later", loads([{ key: "A-1" }, { mission: "a-1-scoped", mode: "plan" }, { mission: "a-2-loaded", mode: "build" }, { key: "A-9" }]));
  assert.equal(await find({ scope: "session-1", launch: "l-later" }), loaded);
});

test("AC2 the record is read on each call, so a session that switches missions follows", async () => {
  record("l-switch", loads([{ mission: "a-2-loaded" }]));
  assert.equal(await find({ scope: "session-2", launch: "l-switch" }), loaded);
  record("l-switch", loads([{ mission: "a-2-loaded" }, { mission: "a-1-scoped" }]));
  assert.equal(await find({ scope: "session-2", launch: "l-switch" }), scoped);
});

for (const [name, launch, text] of [
  ["an unreadable record", "l-bad", "{ not json"],
  ["a record of the wrong shape", "l-shape", JSON.stringify({ loads: "a-2-loaded" })],
  ["a record that names no mission", "l-none", loads([{ key: "A-1" }])],
  ["a record that names a mission with no worktree", "l-gone", loads([{ mission: "a-3-nowhere" }])],
  ["no record", "l-missing", null],
  ["a launch id that is not a file name", "../../../etc/x", null],
]) {
  test(`AC2 ${name} gives the start folder`, async () => {
    if (text) record(/** @type {string} */ (launch), text);
    assert.equal(await find({ scope: "session-3", launch: /** @type {string} */ (launch) }), repo);
  });
}

test("AC2 no launch id and a scope that names nothing gives the start folder", async () => {
  assert.equal(await find({ scope: "default" }), repo);
});

test("AC2 a start folder outside any repository gives the start folder", async () => {
  const outside = fs.mkdtempSync(path.join(root, "outside-"));
  assert.equal(await find({ scope: "a-1-scoped", start: outside }), outside);
});

test("AC2 a worktree list with malformed rows gives the start folder, not an error", async () => {
  const bin = path.join(root, "odd-topgun");
  fs.writeFileSync(bin, `#!/bin/sh\necho '{"body":[null,7,{"mission":"a-1-scoped","present":true,"worktree":null}]}'\n`);
  fs.chmodSync(bin, 0o755);
  assert.equal(await workFolder({ topgun: bin, project: "proj", scope: "a-9-odd", start: repo, env: {} }), repo);
});

test("AC2 no topgun gives the start folder", async () => {
  assert.equal(await workFolder({ topgun: null, project: "proj", scope: "a-1-scoped", start: repo, env: {} }), repo);
});

test("AC2 a worktree removed after it was found is not used again", async () => {
  const gone = worktree("a-4-removed");
  assert.equal(await find({ scope: "a-4-removed" }), gone);
  git(repo, ["worktree", "remove", "--force", gone]);
  assert.equal(await find({ scope: "a-4-removed" }), repo);
});
