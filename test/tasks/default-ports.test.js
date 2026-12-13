// TG-279 AC1: tracker and host are offered in every project whose list does not name them; the list
// on disk is never rewritten, and a list that names a port keeps control of it.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { FAKE_TOPGUN, setup } from "../helpers.js";

const t = await setup({ checks: false });
after(() => t.close());

const PORT_ENTRIES = `return catalog.filter((e) => e.server === "tracker" || e.server === "host").map((e) => ({ fn: e.fn, signature: e.signature }));`;
/** The port entries `search` lists for a project. @param {string} project */
const portEntries = async (project) => {
  const r = await t.cli(["search", "--project", project, "--json", "--topgun", FAKE_TOPGUN], { stdin: PORT_ENTRIES });
  assert.equal(r.json?.outcome, "ok", r.stdout + r.stderr);
  return /** @type {Array<{ fn: string, signature: string }>} */ (r.json.result);
};

test("AC1 a list written before this change offers the typed tracker and host verbs, and stays as it was", async () => {
  t.writeProject("old", { context7: { tools: "*" } });
  const file = path.join(t.home, "projects", "old", "run", "servers.json");
  const before = fs.readFileSync(file);
  const entries = await portEntries("old");
  const fns = entries.map((e) => e.fn);
  for (const fn of ["tracker.read", "tracker.comment", "host.crFind", "host.crOpen"]) assert.ok(fns.includes(fn), `${fn} missing from ${fns.join(", ")}`);
  assert.ok(entries.every((e) => e.signature.includes("(")), "a port verb has no typed signature");
  assert.ok(fs.readFileSync(file).equals(before), "the list file changed");
});

test("AC1 a list that names tracker with [read] offers only tracker.read of the tracker verbs, and every host verb", async () => {
  t.writeProject("narrow", { context7: { tools: "*" }, tracker: { tools: ["read"] } });
  const fns = (await portEntries("narrow")).map((e) => e.fn);
  assert.deepEqual(fns.filter((f) => f.startsWith("tracker.")), ["tracker.read"]);
  assert.ok(fns.includes("host.crFind"));
});

test("AC1 a list that names a port with no tools offers none of its verbs", async () => {
  t.writeProject("none", { host: { tools: [] } });
  const fns = (await portEntries("none")).map((e) => e.fn);
  assert.equal(fns.filter((f) => f.startsWith("host.")).length, 0);
  assert.ok(fns.includes("tracker.read"));
});
