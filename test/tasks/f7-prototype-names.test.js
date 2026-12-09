// REVIEW F7 (C4, §4): a tool named like an Object.prototype member (toString, constructor) is not
// "classed" by inheritance: it is never offered, and a forged call to it is refused.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setup } from "../helpers.js";
import { sha } from "../../src/host/catalog.js";
import { loadDeclaration } from "../../src/host/config.js";
import { refusal } from "../../src/host/catalog.js";

const t = await setup();
after(() => t.close());

const ECHO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "stub", "echo-server.js");
const decl = { name: "echo", transport: { type: "stdio", command: process.execPath, args: [ECHO] }, version: "1.0.0", visibility: "public", auth: "none", keys: [], tools: { forms: { class: "read" } } };
const text = JSON.stringify(decl, null, 2);
fs.writeFileSync(path.join(t.home, "servers", "echo.json"), text);
fs.writeFileSync(path.join(t.home, "servers", "echo.check.json"), JSON.stringify({ ok: true, declarationHash: sha(text) }));
t.writeProject("ek", { echo: { tools: "*" } });

test("F7 refusal(): a prototype-named tool is not classed", () => {
  const d = loadDeclaration(path.join(t.home, "servers"), "echo");
  for (const name of ["toString", "constructor", "hasOwnProperty", "__proto__"]) {
    assert.equal(refusal(d, { tools: "*" }, name), "not classed in the declaration", name);
  }
  assert.equal(refusal(d, { tools: "*" }, "forms"), null);
});

test("F7 search does not offer toString or constructor", async (tt) => {
  const r = await t.cli(["search", "--project", "ek", "--json"], { stdin: `return catalog.filter((c) => c.server === "echo").map((c) => c.tool + ":" + c.class);` });
  tt.diagnostic(JSON.stringify(r.json?.result));
  assert.deepEqual(r.json?.result, ["forms:read"]);
});

test("F7 a forged call to echo.toString is refused with TG-RUN-002", async () => {
  const r = await t.cli(["run", "--project", "ek", "--json"], {
    stdin: `Deno.stdout.writeSync(new TextEncoder().encode("\\u001eRPC " + JSON.stringify({ id: 1, server: "echo", tool: "toString", args: {} }) + "\\n"));\nconst { value } = await Deno.stdin.readable.getReader().read();\nreturn JSON.parse(new TextDecoder().decode(value)).error?.code ?? "VALUE";`,
  });
  assert.equal(r.json?.result, "TG-RUN-002");
});
