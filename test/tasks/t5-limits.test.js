// T5 Limits (DESIGN §10): deadline kill, output cap, per-call byte cap, key scrub.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { KEYS, setup } from "../helpers.js";
import { LIMITS, loadProject } from "../../src/host/config.js";

const t = await setup();
after(() => t.close());

test("T5 deadline (C8): a sync infinite loop dies at the deadline with TG-RUN-005; no process is left", async (tt) => {
  const t0 = Date.now();
  const r = await t.run(`await stubB.lookup({ name: "before-loop" });\nwhile (true) {}`, { timeout: 2000, scope: "loop" });
  const ms = Date.now() - t0;
  tt.diagnostic(`${r.report} · ${r.error?.why}`);
  assert.equal(r.error?.code, "TG-RUN-005");
  assert.match(r.error?.why ?? "", /killed after 2000 ms \(SIGKILL\); 1 calls had been made/);
  assert.match(r.report, /^timeout · 1 calls/);
  assert.ok(ms < 15_000, `took ${ms} ms`);
  const left = execFileSync("ps", ["-axo", "command"], { encoding: "utf8" }).split("\n").filter((l) => l.includes(t.home) && l.includes("prog.ts"));
  assert.deepEqual(left, []);
});

test("T5 deadline-defaults (C8): 30 s by default, at most 120 s even if a project list asks for more", () => {
  const file = path.join(t.home, "projects", "long", "run", "servers.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ servers: {}, limits: { timeoutMs: 600_000, maxTimeoutMs: 600_000 } }));
  const w = loadProject(file, "long");
  assert.equal(LIMITS.timeoutMs, 30_000);
  assert.equal(w.limits.maxTimeoutMs, 120_000);
  assert.equal(w.limits.timeoutMs, 120_000);
});

test("T5 output-cap (C9): a 150 KB result is cut at 8,000 characters with TG-RUN-006; the run is still ok", async (tt) => {
  const r = await t.run(`return await stubA.big({ chars: 150000 });`);
  const text = await t.cli(["run", "--project", "proj", "--topgun", "/nonexistent"], { stdin: `return await stubA.big({ chars: 150000 });` });
  tt.diagnostic(r.report);
  assert.equal(r.outcome, "ok");
  assert.equal(r.warnings[0]?.code, "TG-RUN-006");
  assert.match(text.stdout, /\n--- TRUNCATED \(\d+ chars; cap 8000\)\n--- warning\nTG-RUN-006 output cut at the cap/);
  const body = text.stdout.slice(text.stdout.indexOf("\n") + 1);
  assert.ok(body.length <= 8000, `body ${body.length} chars, the marker and warning included`);
  assert.ok(body.indexOf("\n--- TRUNCATED") > 7000, "the cut keeps most of the cap for the result");
  assert.equal(text.code, 0);
});

test("T5 per-call cap (C9): a result over the per-call byte cap refuses with TG-RUN-009", async () => {
  const r = await t.run(`return (await stubA.big({ chars: 2100000 })).length;`);
  assert.equal(r.error?.code, "TG-RUN-009");
  assert.match(r.error?.why ?? "", /per-call cap is 2000000/);
});

test("T5 key-scrub (C2): a key echoed by a server is scrubbed before the program and the model see it", async (tt) => {
  const r = await t.run(`
const a = await stubA.echoKey({ echo: true });
const h = await stubHttp.echoKey({ echo: true });
console.log(a, h);
return { a, h, programHeldKey: a.includes("fake-stub-a") || h.includes("fake-http") };`);
  const text = await t.cli(["run", "--project", "proj"], { stdin: `return await stubA.echoKey({ echo: true });` });
  tt.diagnostic(`program saw: ${r.result.a} / ${r.result.h}`);
  assert.equal(r.result.a, "my key is <STUB_A_KEY>");
  assert.equal(r.result.h, "my key is <STUB_HTTP_KEY>");
  assert.equal(r.result.programHeldKey, false);
  for (const out of [JSON.stringify(r), text.stdout, text.stderr]) {
    assert.ok(!out.includes(KEYS.STUB_A_KEY) && !out.includes(KEYS.STUB_HTTP_KEY), "a key value leaked");
  }
  const runs = fs.readFileSync(path.join(t.home, "runs.jsonl"), "utf8");
  assert.ok(!runs.includes(KEYS.STUB_A_KEY) && !runs.includes(KEYS.STUB_HTTP_KEY));
});
