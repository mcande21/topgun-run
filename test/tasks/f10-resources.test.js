// REVIEW F10 and F11 (resources): scratch disk use and entry count are capped before a run starts,
// Deno's per-run storage does not pile up in the runner home, and the scratch dir is reset to 0700.
// Workers are bounded only by the deadline and Deno's per-isolate heap: see SECURITY.md.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setup } from "../helpers.js";

const t = await setup();
after(() => t.close());

/** @param {string} scope */
const scratchOf = (scope) => {
  const d = path.join(t.home, "scratch", scope);
  fs.mkdirSync(d, { recursive: true });
  return d;
};

test("F10 scratch over the size quota: the run refuses before it starts (TG-RUN-009)", async (tt) => {
  const d = scratchOf("big");
  fs.closeSync(fs.openSync(path.join(d, "fill.bin"), "w"));
  fs.truncateSync(path.join(d, "fill.bin"), 300 * 1024 * 1024);
  const r = await t.run(`return "ran";`, { scope: "big" });
  tt.diagnostic(`${r.error?.code} ${r.error?.why}`);
  assert.equal(r.error?.code, "TG-RUN-009");
  assert.match(r.error?.why ?? "", /scratch dir/);
  assert.equal(r.result, undefined);
  fs.rmSync(path.join(d, "fill.bin"));
});

test("F10 scratch with too many entries: the run refuses before it starts (TG-RUN-009)", async () => {
  const d = scratchOf("many");
  for (let i = 0; i < 20_001; i++) fs.writeFileSync(path.join(d, `f${i}`), "");
  const r = await t.run(`return "ran";`, { scope: "many" });
  assert.equal(r.error?.code, "TG-RUN-009");
  assert.match(r.error?.why ?? "", /entries/);
});

test("F10 Deno's per-run storage (localStorage, Cache API) is not left in the runner home", async () => {
  const r = await t.run(`localStorage.setItem("mark", "x".repeat(100000));\nconst c = await caches.open("x");\nawait c.put("http://a/", new Response("cached"));\nreturn "stored";`, { scope: "store" });
  assert.equal(r.outcome, "ok");
  const left = fs.existsSync(path.join(t.home, "deno", "location_data")) ? fs.readdirSync(path.join(t.home, "deno", "location_data")) : [];
  assert.deepEqual(left, []);
});

test("F11 a program that opens its scratch dir to everyone finds it 0700 again at the next run", async () => {
  await t.run(`await Deno.chmod(scratch, 0o777);\nreturn "opened";`, { scope: "mode" });
  const r = await t.run(`return (await Deno.stat(scratch)).mode! & 0o777;`, { scope: "mode" });
  assert.equal(r.result, 0o700);
});
