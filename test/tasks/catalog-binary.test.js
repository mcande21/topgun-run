// TG-279 AC4: the catalogue follows the `topgun` binary. A verb added to the schema of the binary at the
// same path shows in search, with no cache cleared by hand.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { FAKE_TOPGUN, setup } from "../helpers.js";

const t = await setup({ checks: false });
after(() => t.close());

const TRACKER_FNS = `return catalog.filter((e) => e.server === "tracker").map((e) => e.fn);`;

test("AC4 a tracker verb added to the binary at the same path shows in search", async () => {
  const bin = path.join(t.home, "bin", "topgun");
  fs.mkdirSync(path.dirname(bin));
  fs.copyFileSync(FAKE_TOPGUN, bin);
  fs.chmodSync(bin, 0o755);
  const search = async () => {
    const r = await t.cli(["search", "--project", "proj", "--json", "--topgun", bin], { stdin: TRACKER_FNS });
    assert.equal(r.json?.outcome, "ok", r.stdout + r.stderr);
    return /** @type {string[]} */ (r.json.result);
  };
  assert.ok(!(await search()).includes("tracker.watch"));

  const marker = "  tracker: {\n";
  const src = fs.readFileSync(FAKE_TOPGUN, "utf8");
  assert.ok(src.includes(marker));
  fs.writeFileSync(bin, src.replace(marker, `${marker}    watch: verb("read", "Watch a ticket.", obj({ key: S }, ["key"])),\n`));
  assert.ok((await search()).includes("tracker.watch"), "the new verb is missing: the catalogue was not rebuilt");
});

test("AC4 a binary whose schema fails does not force a rebuild on every run of a list that does not name the ports", async () => {
  const bin = path.join(t.home, "bin-broken", "topgun");
  fs.mkdirSync(path.dirname(bin));
  fs.writeFileSync(bin, "#!/bin/sh\nexit 1\n");
  fs.chmodSync(bin, 0o755);
  /** The catalogue meta of a project after one search with the broken binary. @param {string} project */
  const metaOf = async (project) => {
    const r = await t.cli(["search", "--project", project, "--json", "--topgun", bin], { stdin: `return catalog.length;` });
    assert.equal(r.json?.outcome, "ok", r.stdout + r.stderr);
    const metas = fs.readdirSync(t.home, { recursive: true, encoding: "utf8" }).filter((p) => p.endsWith(path.join(project, "meta.json")));
    assert.equal(metas.length, 1, `meta files: ${metas.join(", ")}`);
    const meta = JSON.parse(fs.readFileSync(path.join(t.home, metas[0]), "utf8"));
    assert.ok(meta.servers.some((/** @type {any} */ s) => s.name === "tracker" && /^not offered/.test(s.status)), JSON.stringify(meta.servers));
    return meta;
  };
  t.writeProject("noports", { "stub-a": { tools: "*" } });
  assert.equal((await metaOf("noports")).retry, false, "a schema failure of a default port marks the catalogue for rebuild on every run");
  assert.equal((await metaOf("proj")).retry, true, "a list that names the ports no longer retries the schema");
});
