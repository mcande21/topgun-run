// TG-279 AC2: each port call runs with the session's project and in the mission's worktree; the voice
// check runs in the worktree too. The program cannot pick the project.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setup } from "../helpers.js";

const t = await setup({ checks: false });
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "topgun-run-folder-")));
after(async () => {
  await t.close();
  fs.rmSync(root, { recursive: true, force: true });
});

const git = (/** @type {string} */ cwd, /** @type {string[]} */ args) => execFileSync("git", args, { cwd, stdio: "pipe" });
const repo = path.join(root, "api");
fs.mkdirSync(repo);
git(repo, ["init", "-q", "-b", "main"]);
git(repo, ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "first"]);
const wt = path.join(repo, ".claude", "worktrees", "a-7-port");
git(repo, ["worktree", "add", "-q", "-b", "a-7-port", wt]);

test("AC2 a port call runs in the scope's worktree with the session's project", async () => {
  const r = await t.run(`return await host.whereami({});`, { scope: "a-7-port", cwd: repo });
  assert.equal(r.outcome, "ok", JSON.stringify(r.error));
  assert.deepEqual(r.result, { cwd: wt, project: "proj" });
});

test("AC2 a project field in the input does not change the project", async () => {
  const r = await t.run(`return await host.whereami({ project: "other" } as any);`, { scope: "a-7-port", cwd: repo });
  assert.deepEqual(r.result, { cwd: wt, project: "proj" });
});

test("AC2 the voice check of a colleague-visible write runs in the worktree", async () => {
  const r = await t.run(`return await tracker.comment({ key: "A-7", body: "release notes draft" });`, { scope: "a-7-port", cwd: repo });
  assert.equal(r.outcome, "ok", JSON.stringify(r.error));
  const voice = t.portCalls().filter((c) => c.voice);
  assert.equal(voice.at(-1)?.cwd, wt);
});

test("AC2 with no mission the port call runs in the start folder", async () => {
  const r = await t.run(`return await host.whereami({});`, { scope: "session-1", cwd: repo });
  assert.deepEqual(r.result, { cwd: repo, project: "proj" });
});
