// T6 Per-server check (DESIGN §4) against the stub. Real servers: test/live (npm run test:live).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setup } from "../helpers.js";

const t = await setup();
after(() => t.close());
const EXAMPLES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "examples");

/** @param {string} name @param {(d: any) => void} edit */
function editDecl(name, edit) {
  const file = path.join(t.home, "servers", `${name}.json`);
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  edit(d);
  fs.writeFileSync(file, JSON.stringify(d, null, 2));
}

test("T6 stub passes all six steps; the result is kept beside the declaration", async () => {
  const kept = JSON.parse(fs.readFileSync(path.join(t.home, "servers", "stub-a.check.json"), "utf8"));
  assert.equal(kept.ok, true);
  assert.deepEqual(kept.items.map((/** @type {any} */ i) => [i.n, i.ok]), [[1, true], [2, true], [3, true], [4, true], [5, true], [6, true]]);
  assert.equal(kept.samples.echo_key, "no key shown");
});

test("T6 a tool without a hint fails step 4, and the server is no longer offered", async () => {
  editDecl("stub-b", (d) => delete d.tools.lookup.hint);
  const r = await t.cli(["check-server", "stub-b", "--json"]);
  assert.equal(r.code, 1);
  assert.equal(r.json.items[3].ok, false);
  assert.match(r.json.items[3].detail, /lookup: write a "hint"/);
  const cat = await t.cli(["catalog", "--project", "proj", "--json"]);
  const b = cat.json.servers.find((/** @type {any} */ s) => s.name === "stub-b");
  assert.equal(b.status, "check needed");
  const run = await t.run(`return await stubB.lookup({ name: "x" });`);
  assert.equal(run.error?.code, "TG-RUN-001");
});

test("T6 a possible write left unclassed fails step 6", async () => {
  editDecl("stub-a", (d) => delete d.tools.note_write);
  const r = await t.cli(["check-server", "stub-a", "--json"]);
  assert.equal(r.json.items[5].ok, false);
  assert.match(r.json.items[5].detail, /class these tools \(they may write\): note_write/);
});

test("T6 a pinned version the server does not report fails step 1", async () => {
  editDecl("stub-http", (d) => (d.version = "0.9.0"));
  const r = await t.cli(["check-server", "stub-http", "--json"]);
  assert.equal(r.json.items[0].ok, false);
  assert.match(r.json.items[0].detail, /server reports 1\.0\.0; pinned 0\.9\.0/);
});

test("T6 mcp-atlassian example: with no token, check-server stops at sign-in and says where the token goes", async () => {
  fs.copyFileSync(path.join(EXAMPLES, "servers", "mcp-atlassian.json"), path.join(t.home, "servers", "mcp-atlassian.json"));
  const r = await t.cli(["check-server", "mcp-atlassian", "--json"], { env: { CONFLUENCE_API_TOKEN: undefined } });
  assert.equal(r.code, 1);
  assert.equal(r.json.items[0].ok, false);
  assert.match(r.json.items[0].detail, /TG-RUN-008 .*CONFLUENCE_API_TOKEN/);
});
