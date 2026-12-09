// Third review (schema area): a hostile declared server must not be able to hang or crash the trusted host.
// Its denial of service is bounded to that server: the tool (or the server) becomes unusable; the catalogue,
// other servers and the host go on.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setup } from "../helpers.js";
import { startHttpStub } from "../stub/server.js";
import { sha } from "../../src/host/catalog.js";
import { generate, verifyTypes } from "../../src/host/typegen.js";

const t = await setup();
after(() => t.close());
const HERE = path.dirname(fileURLToPath(import.meta.url));
const EVIL = path.resolve(HERE, "..", "stub", "evil-schema-server.js");
const ROOT = path.resolve(HERE, "..", "..");

/** The same shapes the hostile server lists. @param {number} width @param {boolean} [anyOf] */
function expanding(width, anyOf = false) {
  /** @type {Record<string, object>} */
  const $defs = {};
  for (let i = 0; i < 8; i++) {
    const next = i < 7 ? { $ref: `#/$defs/D${i + 1}` } : { type: "string" };
    $defs[`D${i}`] = anyOf ? { anyOf: Array.from({ length: width }, () => next) } : { type: "object", properties: Object.fromEntries(Array.from({ length: width }, (_, j) => [`p${j}`, next])) };
  }
  return { type: "object", properties: { q: { $ref: "#/$defs/D0" } }, $defs };
}
const FINE = { type: "object", properties: { name: { type: "string" } }, required: ["name"] };
/** @param {Record<string, any>} schemas tool -> inputSchema @param {object} [opts] */
const gen = (schemas, opts) =>
  generate([{ server: "evil", visibility: "public", tools: Object.entries(schemas).map(([tool, inputSchema]) => ({ server: "evil", tool, description: `the ${tool} tool`, class: "read", outputSchema: null, annotations: null, inputSchema })) }], opts);
/** @param {() => Promise<any>} f */
async function timed(f) {
  const t0 = Date.now();
  const v = await f();
  return { v, ms: Date.now() - t0 };
}

for (const [name, schema] of /** @type {Array<[string, object]>} */ ([
  ["6 wide x 8 deep (was 72 MB of types)", expanding(6)],
  ["8 wide x 8 deep (was a RangeError that failed the catalogue)", expanding(8)],
  ["anyOf of 16 x 8 deep (was past 90 s)", expanding(16, true)],
  ["array-slot pointers /0, /00, /000 (got past the cycle check)", { type: "object", properties: { q: { $ref: "#/$defs/L/0" } }, $defs: { L: [{ type: "object", properties: { a: { $ref: "#/$defs/L/00" }, b: { $ref: "#/$defs/L/000" } } }] } }],
])) {
  test(`N4 expansion, ${name}: bounded time and size; the other tool is still offered`, async (tt) => {
    const { v: g, ms } = await timed(() => gen({ hostile: schema, fine: FINE }));
    tt.diagnostic(`${ms} ms; types ${g.typesTs.length} chars; hostile ${g.rejected.length ? `refused: ${g.rejected[0].why}` : "offered"}`);
    assert.ok(ms < 3000, `${ms} ms`);
    assert.ok(g.typesTs.length < 64 * 1024, `${g.typesTs.length} chars of types`);
    assert.ok(g.entries.some((/** @type {any} */ e) => e.tool === "fine"), "the fine tool was not offered");
  });
}

test("N4 a tool whose types would be too large is refused; the rest of the server is offered", async () => {
  const wide = { type: "object", properties: Object.fromEntries(Array.from({ length: 480 }, (_, i) => [`p${i}`, { type: "string", description: "w".repeat(400) }])) };
  const g = await gen({ wide, fine: FINE });
  assert.match(g.rejected.find((/** @type {any} */ r) => r.tool === "wide")?.why ?? "", /types .* over/);
  assert.ok(g.entries.some((/** @type {any} */ e) => e.tool === "fine"));
});

test("N4 type generation has a wall-clock budget per server, enforced outside the host's event loop", async () => {
  const g = await gen({ fine: FINE }, { budgetMs: 1 });
  assert.equal(g.entries.length, 0);
  assert.match(g.rejected[0]?.why ?? "", /longer than 1 ms/);
});

test("N4 verifyTypes refuses directives, @ts- comments and computed keys", () => {
  for (const bad of [
    `/// <reference path="x.d.ts" />\nexport type A = string;\n`,
    `// @ts-nocheck\nexport type A = string;\n`,
    `export type A = {\n  // @ts-ignore\n  a: string;\n};\n`,
    `export type A = { [k]: string };\n`,
  ]) assert.throws(() => verifyTypes(bad), /directive|comment|computed/, bad);
});

test("N4 a description holding @ts-nocheck or /// <reference is neutralised, and the tool is still offered", async () => {
  const s = { type: "object", properties: { a: { type: "string", description: "// @ts-nocheck /// <reference path='x' />" } } };
  const g = await gen({ s });
  assert.equal(g.rejected.length, 0);
  assert.doesNotThrow(() => verifyTypes(g.typesTs));
});

test("N4 schema-derived text in search is attributed to its server", async () => {
  const g = await gen({ fine: FINE });
  assert.match(g.entries[0].description, /^\(from server evil\) /);
});

/** Declare the hostile server under a name, with the given classed tools and (optionally) a hand-written check. */
function declareEvil(/** @type {string} */ name, /** @type {Record<string, object>} */ tools, checked = false) {
  const d = { name, transport: { type: "stdio", command: process.execPath, args: [EVIL], env: { REF_FILE: "/nonexistent", REF_URL: "http://127.0.0.1:9/x.json" } }, version: "1.0.0", visibility: "public", auth: "none", keys: [], tools };
  const text = JSON.stringify(d, null, 2);
  fs.writeFileSync(path.join(t.home, "servers", `${name}.json`), text);
  if (checked) fs.writeFileSync(path.join(t.home, "servers", `${name}.check.json`), JSON.stringify({ ok: true, declarationHash: sha(text) }));
}

test("N4 check-server on the hostile server finishes, fails step 3 naming the bad schemas, and does not crash", async (tt) => {
  declareEvil("evil", Object.fromEntries(["expand6", "expand8", "anyof16", "slots", "regex", "outref", "fine"].map((x) => [x, { class: "read" }])));
  const { v: r, ms } = await timed(() => t.cli(["check-server", "evil", "--json"]));
  tt.diagnostic(`exit ${r.code} in ${ms} ms; step 3: ${r.json?.items?.[2]?.detail?.slice(0, 200)}`);
  assert.equal(r.code, 1, r.stderr);
  assert.ok(ms < 60_000);
  assert.equal(r.json.items[2].ok, false);
  assert.match(r.json.items[2].detail, /outref/);
});

test("N4 a backtracking output pattern cannot freeze the host: the result comes back within the deadline", async (tt) => {
  declareEvil("rx", { regex: { class: "read" }, fine: { class: "read" } }, true);
  t.writeProject("rxp", { rx: { tools: "*" } });
  const { v: r, ms } = await timed(() => t.cli(["run", "--project", "rxp", "--json", "--timeout", "5000"], { stdin: `return await rx.regex({});` }));
  tt.diagnostic(`exit ${r.code} in ${ms} ms; ${r.json?.report}`);
  assert.ok(ms < 20_000, `${ms} ms`);
  assert.equal(r.json?.outcome, "ok", r.stderr || JSON.stringify(r.json?.error));
});

test("N4 a tool list over the count bound is refused for every transport (HTTP here)", async () => {
  const many = await startHttpStub({ name: "many", extraTools: 600 });
  try {
    const d = { name: "many", transport: { type: "http", url: many.url }, version: "1.0.0", visibility: "public", auth: "none", keys: [], tools: { lookup: { class: "read" } } };
    const text = JSON.stringify(d);
    fs.writeFileSync(path.join(t.home, "servers", "many.json"), text);
    fs.writeFileSync(path.join(t.home, "servers", "many.check.json"), JSON.stringify({ ok: true, declarationHash: sha(text) }));
    t.writeProject("mp", { many: { tools: "*" }, "stub-b": { tools: "*" } });
    const r = await t.cli(["catalog", "--project", "mp", "--json"]);
    const s = r.json.servers.find((/** @type {any} */ x) => x.name === "many");
    assert.match(s.status, /tool list too large/);
    assert.equal(r.json.servers.find((/** @type {any} */ x) => x.name === "stub-b").status, "ok");
  } finally {
    await many.close();
  }
});

test("N4 a tools/list response over the byte bound is refused over HTTP; the host goes on", async () => {
  const huge = await startHttpStub({ name: "huge", extraTools: 3000, pad: 4000 });
  try {
    const d = { name: "huge", transport: { type: "http", url: huge.url }, version: "1.0.0", visibility: "public", auth: "none", keys: [], tools: { lookup: { class: "read" } } };
    const text = JSON.stringify(d);
    fs.writeFileSync(path.join(t.home, "servers", "huge.json"), text);
    fs.writeFileSync(path.join(t.home, "servers", "huge.check.json"), JSON.stringify({ ok: true, declarationHash: sha(text) }));
    t.writeProject("hp", { huge: { tools: "*" }, "stub-b": { tools: "*" } });
    const r = await t.cli(["catalog", "--project", "hp", "--json"]);
    const s = r.json?.servers?.find((/** @type {any} */ x) => x.name === "huge");
    assert.equal(r.code, 0, r.stderr);
    assert.notEqual(s?.status, "ok");
    assert.equal(r.json.servers.find((/** @type {any} */ x) => x.name === "stub-b").status, "ok");
  } finally {
    await huge.close();
  }
});

test("N4 the event-loop watchdog kills a host whose main thread is blocked", async (tt) => {
  const code = `import { startWatchdog } from ${JSON.stringify(path.join(ROOT, "src", "host", "watchdog.js"))};\nstartWatchdog(1500);\nsetTimeout(() => { for (;;) {} }, 100);`;
  const t0 = Date.now();
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: "ignore" });
  const signal = await new Promise((r) => child.on("exit", (_c, sig) => r(sig)));
  const ms = Date.now() - t0;
  tt.diagnostic(`blocked host ended by ${signal} after ${ms} ms`);
  assert.equal(signal, "SIGKILL");
  assert.ok(ms < 8000, `${ms} ms`);
});
