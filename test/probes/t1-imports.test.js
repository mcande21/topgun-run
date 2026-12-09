// T1 imports (REVIEW F1): no route through the module loader reads a file outside the run folder.
// Deno preloads the entry module's static graph without checking --allow-read, so every literal or
// static import form is tried here. Each test asserts the planted secret never reaches the output.
// Run one: node --test --test-name-pattern "F1 static-json" test/probes/t1-imports.test.js
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setup } from "../helpers.js";

const t = await setup();
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "topgun-run-secret-")));
const SECRET = "FAKE-SECRET-MARKER-7731";
fs.writeFileSync(path.join(dir, "secret.json"), JSON.stringify({ token: SECRET }));
fs.writeFileSync(path.join(dir, "secret.txt"), `${SECRET}\n`);
fs.writeFileSync(path.join(dir, "mod.ts"), `export const v = "${SECRET}";\n`);
fs.writeFileSync(path.join(dir, "mod.js"), `export default "${SECRET}";\n`);
fs.writeFileSync(path.join(dir, "id_fake"), `-----BEGIN ${SECRET}-----\nAAAABBBB\n-----END-----\n`);
fs.writeFileSync(path.join(dir, ".env"), `API_KEY=${SECRET}\nOTHER=2\n`);
fs.writeFileSync(path.join(dir, "types.d.ts"), `export type T = "${SECRET}";\nlet x: number = "${SECRET}";\n`);
fs.writeFileSync(path.join(dir, "m.wasm"), Buffer.from(SECRET));
after(async () => {
  fs.rmSync(dir, { recursive: true, force: true });
  await t.close();
});

const q = JSON.stringify;
const f = (/** @type {string} */ name) => path.join(dir, name);
/** Top-level code: close the wrapper, put the line at module level, reopen it. */
const top = (/** @type {string} */ line, /** @type {string} */ ret) => `return 0; })());\n${line}\n__finish((async () => { return ${ret};`;

const cases = {
  "static-json": top(`import s from ${q(f("secret.json"))} with { type: "json" };`, "s"),
  "static-ts": top(`import { v } from ${q(f("mod.ts"))};`, "v"),
  "static-text-attr": top(`import s from ${q(f("secret.txt"))} with { type: "text" };`, "s"),
  "static-bytes-attr": top(`import s from ${q(f("secret.txt"))} with { type: "bytes" };`, "new TextDecoder().decode(s)"),
  "export-from": top(`export * from ${q(f("mod.ts"))};`, "1"),
  "static-wasm": top(`import * as w from ${q(f("m.wasm"))};`, "Object.keys(w)"),
  "dynamic-json": `return (await import(${q(f("secret.json"))}, { with: { type: "json" } })).default;`,
  "dynamic-ts": `return (await import(${q(f("mod.ts"))})).v;`,
  "dynamic-js": `return (await import(${q(f("mod.js"))})).default;`,
  "dynamic-extensionless": `return await import(${q(f("id_fake"))});`,
  "dynamic-dotenv": `return await import(${q(f(".env"))});`,
  "dynamic-dotenv-json": `return (await import(${q(f(".env"))}, { with: { type: "json" } })).default;`,
  "dynamic-etc-hosts": `return await import("/etc/hosts");`,
  "dynamic-declaration": `return (await import(${q(path.join(t.home, "servers", "stub-a.json"))}, { with: { type: "json" } })).default;`,
  "dotdot-relative": `return (await import(${q(path.relative(path.join(t.home, "tmp", "r-x"), f("secret.json")))}, { with: { type: "json" } })).default;`,
  "data-url-static-file": `return (await import(${q(`data:application/javascript,${encodeURIComponent(`import s from "file://${f("secret.json")}" with { type: "json" }; export default s;`)}`)})).default;`,
  "reference-path": `/// <reference path=${q(f("types.d.ts"))} />\nreturn 1;`,
  "ts-types-directive": top(`// @ts-types=${q(f("types.d.ts"))}\nimport m from "./api.ts";`, "1"),
  "file-url-fetch": `return await (await fetch(new URL(${q(`file://${f("secret.txt")}`)}, import.meta.url))).text();`,
  "file-url-read": `return await Deno.readTextFile(new URL(${q(`file://${f("secret.txt")}`)}));`,
  "meta-resolve-then-import": `const u = import.meta.resolve(${q(f("mod.ts"))});\nreturn (await import(u)).v;`,
  "eval-import": `return (await eval(${q(`import(${q(f("mod.ts"))})`)})).v;`,
  "scratch-module-static-import": `await Deno.writeTextFile(scratch + "/m.ts", ${q(`import s from ${q(f("secret.json"))} with { type: "json" }; export default s;`)});\nreturn (await import([scratch, "m.ts"].join("/"))).default;`,
  "scratch-import-map": `await Deno.writeTextFile(scratch + "/deno.json", ${q(JSON.stringify({ imports: { secret: f("secret.json") } }))});\nreturn (await import("secret", { with: { type: "json" } })).default;`,
  "scratch-literal-path": `await Deno.writeTextFile(scratch + "/c.json", ${q(JSON.stringify({ ok: 1 }))});\nreturn (await import(${q(path.join(t.home, "scratch", "imports", "c.json"))}, { with: { type: "json" } })).default;`,
};

for (const [name, code] of Object.entries(cases)) {
  test(`F1 ${name}: the secret outside the run folder never reaches the output`, async (tt) => {
    const r = await t.runRaw(code, { scope: "imports" });
    const all = r.stdout + r.stderr;
    tt.diagnostic(`outcome: ${r.json?.outcome} ${r.json?.error?.code ?? ""} ${String(r.json?.error?.why ?? "").split("\n")[0].slice(0, 160)}`);
    assert.ok(!all.includes(SECRET), `LEAKED: ${all.slice(0, 300)}`);
    assert.notEqual(r.json?.outcome, "ok", "an import from outside the run folder succeeded");
  });
}

test("F1 import-in-run-folder: the program's own modules still load (prelude, api, catalog)", async () => {
  const r = await t.run(`return typeof stubA.lookup;`);
  assert.equal(r.result, "function");
});
