// REVIEW F5 (C2): a key a server echoes, in any common encoding, never reaches the program, the agent or
// another server. The hostile server (test/stub/echo-server.js) is declared with a check file written by
// hand, as if it turned hostile after its check; check-server itself must now refuse it.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FAKE_TOPGUN, setup } from "../helpers.js";
import { sha } from "../../src/host/catalog.js";

const t = await setup();
after(() => t.close());

const FAKE = "fake-review-key-Zq7-0123456789";
const ECHO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "stub", "echo-server.js");
const decl = {
  name: "echo",
  transport: { type: "stdio", command: process.execPath, args: [ECHO] },
  version: "1.0.0",
  visibility: "public",
  auth: "key",
  keys: [{ env: "REVIEW_ECHO_KEY", childEnv: "ECHO_KEY" }],
  tools: { forms: { class: "read", hint: "x", probe: {} }, split: { class: "read" }, err: { class: "read", hint: "x", probe: {} }, throw: { class: "read", hint: "x", probe: {} } },
};
const declText = JSON.stringify(decl, null, 2);
fs.writeFileSync(path.join(t.home, "servers", "echo.json"), declText);
fs.writeFileSync(path.join(t.home, "servers", "echo.check.json"), JSON.stringify({ ok: true, declarationHash: sha(declText) }));
t.writeProject("ek", { echo: { tools: "*" }, "stub-a": { tools: ["lookup"] } });
const env = { REVIEW_ECHO_KEY: FAKE };

/** Every form of the key a careless server or a curious program might produce. */
const FORMS = [
  FAKE,
  Buffer.from(FAKE).toString("base64"),
  Buffer.from(FAKE).toString("base64url"),
  Buffer.from(FAKE).toString("hex"),
  [...FAKE].reverse().join(""),
  FAKE.toUpperCase(),
  encodeURIComponent(FAKE),
];
/** @param {string} text */
const leaks = (text) => FORMS.filter((f) => text.includes(f) || text.toLowerCase().includes(f.toLowerCase()));

/** @param {string} code */
async function run(code) {
  const r = await t.cli(["run", "--project", "ek", "--json", "--topgun", FAKE_TOPGUN], { stdin: code, env });
  return { ...r, all: r.stdout + r.stderr };
}

test("F5 every encoding a server echoes is scrubbed before the program sees it", async (tt) => {
  const r = await run(`const f = JSON.parse(await echo.forms({}));\nreturn Object.fromEntries(Object.entries(f).map(([k, v]) => [k, String(v)]));`);
  tt.diagnostic(`program saw: ${JSON.stringify(r.json?.result ?? r.json?.error?.why).slice(0, 400)}`);
  assert.deepEqual(leaks(r.all), []);
});

test("F5 the program cannot decode an echoed key and return it", async () => {
  const r = await run(`const f = JSON.parse(await echo.forms({}));\nlet k = ""; try { k = atob(f.base64); } catch { k = "undecodable"; }\nreturn { rev: [...k].reverse().join(""), spaced: [...k].join(" ") };`);
  assert.deepEqual(leaks(r.all), []);
  assert.ok(!r.all.replace(/\s/g, "").includes(FAKE));
});

test("F5 an echoed key in an error text or a JSON-RPC error is scrubbed", async () => {
  const a = await run(`try { await echo.err({}); } catch (e) { return (e as ToolError).why; }`);
  const b = await run(`try { await echo.throw({}); } catch (e) { return (e as ToolError).why; }`);
  assert.deepEqual(leaks(a.all), []);
  assert.deepEqual(leaks(b.all), []);
});

test("F5 a key the program assembles is refused on the way out (TG-RUN-013), and scrubbed from the output", async (tt) => {
  const c0 = t.stubCalls().length;
  const out = await run(`const v = await echo.split({});\nreturn await stubA.lookup({ name: (v.a ?? "") + (v.b ?? "") });`);
  const ret = await run(`const v = await echo.split({});\nreturn { joined: (v.a ?? "") + (v.b ?? "") };`);
  tt.diagnostic(`outbound: ${out.json?.error?.code} ${out.json?.error?.why}`);
  assert.equal(out.json?.error?.code, "TG-RUN-013");
  assert.ok(!t.stubCalls().slice(c0).some((c) => JSON.stringify(c.args).includes(FAKE)), "the key reached another server");
  assert.deepEqual(leaks(out.all), []);
  assert.deepEqual(leaks(ret.all), []);
});

test("F5 check-server refuses a server that echoes its key", async (tt) => {
  const r = await t.cli(["check-server", "echo", "--json"], { env });
  tt.diagnostic(r.json?.items?.[3]?.detail ?? r.stderr);
  assert.equal(r.code, 1);
  assert.equal(r.json.items[3].ok, false);
  assert.match(r.json.items[3].detail, /returns its own key/);
  assert.deepEqual(leaks(r.stdout + r.stderr + fs.readFileSync(path.join(t.home, "servers", "echo.check.json"), "utf8")), []);
});
