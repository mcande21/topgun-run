import fs from "node:fs"; import path from "node:path"; import { execSync } from "node:child_process";
import { sha } from "../../../../src/host/catalog.js";
const FAKE = "fake-review-key-Zq7-0123456789";
const sum = (r) => ({ outcome: r.outcome, report: r.report, err: r.error && (r.error.code + " " + String(r.error.why).slice(0, 300)), result: typeof r.result === "string" ? r.result.slice(0, 120) : r.result });
export default async (t) => {
  const decl = { name: "echo", transport: { type: "stdio", command: process.execPath, args: [path.resolve("echo-server.js")] }, version: "1.0.0", visibility: "public", auth: "key",
    keys: [{ env: "REVIEW_ECHO_KEY", childEnv: "ECHO_KEY" }], tools: { forms: { class: "read" } } };
  const text = JSON.stringify(decl, null, 2);
  fs.writeFileSync(path.join(t.home, "servers/echo.json"), text);
  fs.writeFileSync(path.join(t.home, "servers/echo.check.json"), JSON.stringify({ ok: true, declarationHash: sha(text) }));
  fs.writeFileSync((fs.mkdirSync(path.join(t.home, "projects/ek/run"), { recursive: true }), path.join(t.home, "projects/ek/run/servers.json")), JSON.stringify({ id: "ek", servers: { echo: { tools: "*" }, "stub-a": { tools: ["lookup"] } } }));
  const env = { REVIEW_ECHO_KEY: FAKE };
  const run = async (code, extra = []) => {
    const r = await t.cli(["run", "--project", "ek", "--json", ...extra], { stdin: code, env });
    return r.json ?? { raw: (r.stdout + r.stderr).slice(0, 400), exit: r.code };
  };
  const R = {};
  // the key, decoded in the sandbox, sent out as an argument to another server
  const c0 = t.stubCalls().length;
  await run(`const api = await import("./api.ts"); const f = JSON.parse(await api.echo.forms({})); return await api.stubA.lookup({ name: atob(f.base64) }).then((x: string) => x.slice(0, 10));`);
  R.outboundKeyReachedOtherServer = t.stubCalls().slice(c0).some((c) => JSON.stringify(c.args).includes(FAKE));
  // a server tool named toString, with tools "*": is it offered although the declaration does not class it?
  const s = await t.cli(["search", "--project", "ek", "--json"], { stdin: `return { cat: catalog.filter((c) => c.server === "echo").map((c) => c.tool + ":" + c.class), st: servers.find((x) => x.name === "echo") };`, env });
  R.toStringOffered = s.json?.result;
  R.toStringCall = await run(`return await (await import("./api.ts")).echo.toString({});`);
  // resource exhaustion
  R.memory = sum(await t.run(`const a: string[] = []; for (;;) a.push("x".repeat(1 << 20) + a.length);`, { timeout: 30000 }));
  const t1 = Date.now();
  R.syncLoop = { ...sum(await t.run(`for (;;) {}`, { timeout: 2000 })), ms: Date.now() - t1 };
  const t2 = Date.now();
  R.stdoutNoNewline = { ...sum(await t.run(`const b = new TextEncoder().encode("y".repeat(1 << 20)); for (;;) Deno.stdout.writeSync(b);`, { timeout: 30000 })), ms: Date.now() - t2 };
  R.stderrFlood = sum(await t.run(`const b = new TextEncoder().encode("z".repeat(1 << 20)); for (let i = 0; i < 200; i++) Deno.stderr.writeSync(b); Deno.exit(3);`, { timeout: 30000 }));
  R.workerBomb = sum(await t.run(`const src = "data:application/javascript," + encodeURIComponent("for(;;){}"); const ws = []; for (let i = 0; i < 400; i++) ws.push(new Worker(src, { type: "module" })); await new Promise((r) => setTimeout(r, 1500)); return ws.length;`, { timeout: 5000 }));
  R.disk = sum(await t.run(`const b = new Uint8Array(1 << 20); const f = await Deno.open(scratch + "/fill.bin", { write: true, create: true }); for (let i = 0; i < 300; i++) await f.write(b); f.close(); return (await Deno.stat(scratch + "/fill.bin")).size;`, { scope: "disk", timeout: 30000 }));
  fs.rmSync(path.join(t.home, "scratch", "disk"), { recursive: true, force: true });
  const big = await t.cli(["run", "--project", "wb", "--json", "--scope", "x"], { stdin: `return "r".repeat(20_000_000);` });
  R.bigResultJson = { exit: big.code, stdoutBytes: big.stdout.length, parses: !!big.json };
  const bigText = await t.cli(["run", "--project", "wb", "--scope", "x"], { stdin: `return "r".repeat(20_000_000);` });
  R.bigResultText = { exit: bigText.code, stdoutBytes: bigText.stdout.length };
  R.leftover = execSync("pgrep -fl 'deno run' || true", { encoding: "utf8" }).trim();
  return R;
};
