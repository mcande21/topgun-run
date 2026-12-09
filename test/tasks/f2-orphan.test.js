// REVIEW F2 (C8): no Deno process outlives its host, however the host dies.
// Each test starts a run of `for (;;) {}` with a 120 s deadline, kills the host mid-run, and asserts that
// no Deno process of that scope remains a few seconds later.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { BIN, FAKE_TOPGUN, setup } from "../helpers.js";

const t = await setup();
after(() => t.close());

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
/** Deno processes whose arguments name this scope's scratch dir. @param {string} scope */
const denos = (scope) =>
  execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" })
    .split("\n")
    .filter((l) => l.includes("deno") && l.includes(`${t.home}/scratch/${scope}`));
/** @param {string} scope */
async function waitForDeno(scope) {
  for (let i = 0; i < 100 && denos(scope).length === 0; i++) await sleep(100);
  return denos(scope).length;
}
/** Kill whatever is left so a failing test does not leave a loop running. @param {string} scope */
function reap(scope) {
  for (const l of denos(scope)) try { process.kill(Number(l.trim().split(/\s+/)[0]), "SIGKILL"); } catch {}
}

for (const sig of /** @type {const} */ (["SIGKILL", "SIGTERM", "SIGINT"])) {
  test(`F2 host ${sig}: the Deno child dies with the host`, async (tt) => {
    const scope = `orphan-${sig.toLowerCase()}`;
    const host = spawn(process.execPath, [BIN, "run", "--home", t.home, "--project", "proj", "--scope", scope, "--timeout", "120000"], { env: t.env, stdio: ["pipe", "ignore", "ignore"] });
    host.stdin.end("for (;;) {}");
    try {
      assert.ok((await waitForDeno(scope)) > 0, "the run never started");
      host.kill(sig);
      await sleep(3000);
      const left = denos(scope);
      const runDirs = fs.readdirSync(path.join(t.home, "tmp"));
      tt.diagnostic(`host ${sig}: Deno processes left after 3 s: ${left.length}; run folders left: ${runDirs.length}`);
      assert.deepEqual(left, []);
      assert.deepEqual(runDirs, [], "the run folder was left behind");
    } finally {
      reap(scope);
    }
  });
}

test("F2 MCP client disconnects mid-run: the host exits and the Deno child dies", async (tt) => {
  const scope = "orphan-mcp";
  const mcp = spawn(process.execPath, [BIN, "mcp", "--home", t.home, "--project", "proj", "--topgun", FAKE_TOPGUN, "--scope", scope], { env: t.env, stdio: ["pipe", "ignore", "ignore"] });
  const send = (/** @type {object} */ m) => mcp.stdin.write(`${JSON.stringify(m)}\n`);
  try {
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } });
    await sleep(300);
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "run", arguments: { code: "for (;;) {}", timeoutMs: 120000 } } });
    assert.ok((await waitForDeno(scope)) > 0, "the run never started");
    mcp.stdin.end();
    await sleep(3000);
    const left = denos(scope);
    tt.diagnostic(`client gone: host exited: ${mcp.exitCode !== null}; Deno processes left: ${left.length}`);
    assert.deepEqual(left, []);
    assert.notEqual(mcp.exitCode, null, "the MCP host is still running");
  } finally {
    reap(scope);
    try { mcp.kill("SIGKILL"); } catch {}
  }
});
