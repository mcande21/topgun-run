// B3: F2 — does any Deno (or supervisor) process outlive the host or the deadline?
// Kills the host, the supervisor, both, suspends the host, and floods workers/memory; then lists what is left.
import { spawn, execFileSync } from "node:child_process";
import { BIN, FAKE_TOPGUN } from "../../../test/helpers.js";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export default async (t) => {
  const procs = (scope) => execFileSync("ps", ["-axo", "pid=,ppid=,stat=,command="], { encoding: "utf8" }).split("\n")
    .filter((l) => l.includes(`${t.home}/scratch/${scope}`))
    .map((l) => { const [pid, ppid, stat, ...c] = l.trim().split(/\s+/); return { pid: Number(pid), ppid: Number(ppid), stat, kind: c.join(" ").includes("supervisor.js") ? "supervisor" : c[0].endsWith("deno") ? "deno" : c[0] }; });
  const reap = (scope) => { for (const p of procs(scope)) { try { process.kill(p.pid, "SIGCONT"); process.kill(p.pid, "SIGKILL"); } catch {} } };
  const waitFor = async (scope, kind) => { for (let i = 0; i < 150; i++) { const p = procs(scope).find((x) => x.kind === kind); if (p) return p; await sleep(100); } return null; };
  const startRun = (scope, code, timeout) => {
    const host = spawn(process.execPath, [BIN, "run", "--home", t.home, "--project", "proj", "--scope", scope, "--timeout", String(timeout)], { env: t.env, stdio: ["pipe", "pipe", "pipe"] });
    let out = ""; host.stdout.on("data", (d) => (out += d)); host.stderr.on("data", (d) => (out += d));
    host.stdin.end(code);
    return { host, out: () => out };
  };
  const R = {};
  const scenario = async (name, code, timeout, act, waitMs) => {
    const scope = `rv2-${name}`;
    const { host, out } = startRun(scope, code, timeout);
    const deno = await waitFor(scope, "deno");
    const t0 = Date.now();
    let note = "";
    try {
      note = (await act({ host, scope, deno })) ?? "";
      await sleep(waitMs);
      const left = procs(scope);
      R[name] = { started: Boolean(deno), secsAfterAct: Math.round((Date.now() - t0) / 1000), left: left.map((p) => `${p.kind}:${p.stat}`), hostExited: host.exitCode !== null || host.signalCode !== null, hostOut: out().split("\n")[0].slice(0, 140), note };
    } finally {
      reap(scope);
      try { host.kill("SIGCONT"); host.kill("SIGKILL"); } catch {}
    }
  };
  const loop = "for (;;) {}";
  // 1-3: host dies by signal (the builder's tests, rerun)
  for (const sig of ["SIGKILL", "SIGTERM", "SIGINT", "SIGHUP"]) await scenario(`host-${sig}`, loop, 120000, ({ host }) => { host.kill(sig); }, 2500);
  // 4: host's stdin/stdout pipes closed by a vanished parent: destroy our ends of stdout/stderr (EPIPE on write) and stdin
  await scenario("host-pipes-closed", loop, 4000, ({ host }) => { host.stdout.destroy(); host.stderr.destroy(); }, 8000);
  // 5: the supervisor is killed; the host stays up. Is Deno killed at the deadline (4 s)?
  await scenario("supervisor-SIGKILL", loop, 4000, ({ scope }) => { const s = procs(scope).find((p) => p.kind === "supervisor"); process.kill(s.pid, "SIGKILL"); return `killed supervisor ${s ? "yes" : "no"}`; }, 10000);
  // 6: supervisor killed, then the host
  await scenario("supervisor-then-host", loop, 4000, async ({ scope, host }) => { const s = procs(scope).find((p) => p.kind === "supervisor"); process.kill(s.pid, "SIGKILL"); await sleep(500); host.kill("SIGKILL"); }, 10000);
  // 7: host suspended (SIGSTOP) past the deadline (3 s + 2 s grace)
  await scenario("host-SIGSTOP", loop, 3000, ({ host }) => { host.kill("SIGSTOP"); }, 8000);
  // 8: supervisor suspended (SIGSTOP): the host's SIGTERM at the deadline is never handled
  await scenario("supervisor-SIGSTOP", loop, 3000, ({ scope }) => { const s = procs(scope).find((p) => p.kind === "supervisor"); process.kill(s.pid, "SIGSTOP"); }, 8000);
  // 9: worker flood + host SIGKILL
  await scenario("workers-host-SIGKILL", `const src = "data:application/javascript," + encodeURIComponent("for(;;){}"); for (let i = 0; i < 200; i++) new Worker(src, { type: "module" }); for (;;) {}`, 120000, async ({ host }) => { await sleep(1500); host.kill("SIGKILL"); }, 3000);
  // 10: memory balloon in workers, deadline 6 s: is it killed at the deadline, and how big did it get?
  {
    const scope = "rv2-mem-workers";
    const { host, out } = startRun(scope, `const src = "data:application/javascript," + encodeURIComponent("const a = []; for (;;) a.push(new Array(1e6).fill(Math.random()));"); for (let i = 0; i < 16; i++) new Worker(src, { type: "module" }); await new Promise(() => {});`, 6000);
    const deno = await waitFor(scope, "deno");
    let peak = 0;
    const t0 = Date.now();
    while (host.exitCode === null && Date.now() - t0 < 20000) {
      try { const rss = Number(execFileSync("ps", ["-o", "rss=", "-p", String(deno.pid)], { encoding: "utf8" }).trim()); if (rss > peak) peak = rss; } catch {}
      await sleep(250);
    }
    R["mem-workers"] = { peakRssMB: Math.round(peak / 1024), secs: Math.round((Date.now() - t0) / 1000), hostOut: out().split("\n")[0].slice(0, 160), left: procs(scope).length };
    reap(scope);
  }
  // 11: MCP host, client vanishes (stdin end) mid-run; and the MCP host SIGKILLed
  for (const how of ["stdin-end", "SIGKILL"]) {
    const scope = `rv2-mcp-${how}`;
    const mcp = spawn(process.execPath, [BIN, "mcp", "--home", t.home, "--project", "proj", "--topgun", FAKE_TOPGUN, "--scope", scope], { env: t.env, stdio: ["pipe", "ignore", "ignore"] });
    const send = (m) => mcp.stdin.write(`${JSON.stringify(m)}\n`);
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "0" } } });
    await sleep(400);
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "run", arguments: { code: loop, timeoutMs: 120000 } } });
    send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "search", arguments: { code: loop } } });
    await waitFor(scope, "deno");
    await sleep(800);
    const before = procs(scope).map((p) => p.kind);
    if (how === "stdin-end") mcp.stdin.end(); else mcp.kill("SIGKILL");
    await sleep(2500);
    R[`mcp-${how}`] = { before, left: procs(scope).map((p) => `${p.kind}:${p.stat}`), hostExited: mcp.exitCode !== null || mcp.signalCode !== null };
    reap(scope);
    try { mcp.kill("SIGKILL"); } catch {}
  }
  return R;
};
