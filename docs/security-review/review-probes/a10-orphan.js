import { spawn, execSync } from "node:child_process";
import { BIN, FAKE_TOPGUN } from "../../../test/helpers.js";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const denos = (tag) => execSync(`pgrep -f 'deno run.*${tag}' || true`, { encoding: "utf8" }).trim().split("\n").filter(Boolean);
export default async (t) => {
  const R = {};
  for (const sig of ["SIGKILL", "SIGTERM", "SIGINT"]) {
    const scope = `orph${sig}`;
    const host = spawn(process.execPath, [BIN, "run", "--home", t.home, "--workbench", "wb", "--scope", scope, "--timeout", "120000"], { env: t.env, stdio: ["pipe", "pipe", "pipe"] });
    host.stdin.end(`for (;;) {}`);
    await sleep(2500);
    const before = denos(scope).length;
    host.kill(sig);
    await sleep(1500);
    const after = denos(scope);
    R[sig] = { denoBefore: before, denoAfterHostKilled: after.length };
    for (const pid of after) try { process.kill(Number(pid), "SIGKILL"); } catch {}
  }
  // MCP client goes away (stdin closed) mid-run
  const mcp = spawn(process.execPath, [BIN, "mcp", "--home", t.home, "--workbench", "wb", "--topgun", FAKE_TOPGUN, "--scope", "orphmcp"], { env: t.env, stdio: ["pipe", "pipe", "pipe"] });
  const send = (m) => mcp.stdin.write(JSON.stringify(m) + "\n");
  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "0" } } });
  await sleep(500);
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "run", arguments: { code: "for (;;) {}", timeoutMs: 120000 } } });
  await sleep(3000);
  const b = denos("orphmcp").length;
  mcp.stdin.end();
  await sleep(2000);
  const a = denos("orphmcp");
  R.mcpClientGone = { denoBefore: b, denoAfter: a.length, hostExited: mcp.exitCode !== null };
  for (const pid of a) try { process.kill(Number(pid), "SIGKILL"); } catch {}
  try { mcp.kill("SIGKILL"); } catch {}
  return R;
};
