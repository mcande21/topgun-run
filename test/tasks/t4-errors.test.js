// T4 Error shape (DESIGN §6, §10): every failure carries code, what, where (program:<line>:<col> and
// server.tool), why, fix and retryable, so the agent can correct the program in one try.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "../helpers.js";

const t = await setup();
after(() => t.close());

/** Every §6 field is present and typed. @param {any} e */
function assertShape(e) {
  assert.ok(e, "no error");
  assert.match(e.code, /^TG-RUN-\d{3}$/);
  assert.equal(typeof e.what, "string");
  assert.ok(e.what.length > 0);
  assert.ok("program" in e.where && "line" in e.where && "column" in e.where && "tool" in e.where);
  assert.ok(e.why.length > 0 && e.why.length <= 2100);
  assert.ok(e.fix.length > 0);
  assert.equal(typeof e.retryable, "boolean");
}

test("T4 wrong-type: TG-RUN-001, no call made, line in the submitted text, declared type named", async (tt) => {
  const before = t.stubCalls().length;
  const r = await t.run(`// a comment on line 1\nconst text = await stubA.lookup({ name: 3 });\nreturn text;`);
  tt.diagnostic(`--- error as the model sees it\n${r.error && [r.error.code, r.error.where.program, r.error.fix].join(" | ")}`);
  assertShape(r.error);
  assert.equal(r.error.code, "TG-RUN-001");
  assert.equal(r.error.where.program, "program:2:35");
  assert.match(r.error.why, /program:2:35/);
  assert.match(r.error.why, /No call was made/);
  assert.match(r.error.fix, /StubALookupInput is declared at types\.ts:\d+:\d+/);
  assert.equal(r.error.retryable, false);
  assert.equal(t.stubCalls().length, before);
  assert.match(r.report, /^type-error · 0 calls/);
});

test("T4 missing-argument past `as any`: TG-RUN-007 with program:<l>:<c> and server.tool", async (tt) => {
  const r = await t.run(`const input = {} as any;\n// line 2\nconst text = await stubA.lookup(input);\nreturn text;`);
  tt.diagnostic(`${r.error?.code} ${r.error?.where.tool} ${r.error?.where.program}: ${r.error?.why}`);
  assertShape(r.error);
  assert.equal(r.error.code, "TG-RUN-007");
  assert.equal(r.error.where.tool, "stub-a.lookup");
  assert.equal(r.error.where.line, 3);
  assert.equal(r.error.where.program, `program:3:${r.error.where.column}`);
  assert.match(r.error.why, /'name' is required/);
  assert.equal(r.error.retryable, false);
});

test("T4 server-error: the upstream text comes back as TG-RUN-007", async () => {
  const r = await t.run(`return await stubB.lookup({ name: "ok" }).then(() => stubA.fail({ reason: "path outside allowed directories" }));`);
  assertShape(r.error);
  assert.equal(r.error.code, "TG-RUN-007");
  assert.equal(r.error.why, "Upstream refused: path outside allowed directories");
});

test("T4 port-error: the crate's own code is kept inside TG-RUN-007", async () => {
  const r = await t.run(`return await tracker.getIssue({ key: "BAD-1" });`);
  assertShape(r.error);
  assert.equal(r.error.code, "TG-RUN-007");
  assert.equal(r.error.upstreamCode, "TG-TRK-004");
  assert.match(r.error.why, /BAD-1 not found/);
});

test("T4 thrown: a runtime error not from a call is TG-RUN-010 at its program line", async () => {
  const r = await t.run(`const n = 1;\nif (n === 1) throw new RangeError("boom");\nreturn n;`);
  assertShape(r.error);
  assert.equal(r.error.code, "TG-RUN-010");
  assert.equal(r.error.where.program, "program:2:20");
  assert.equal(r.error.why, "RangeError: boom");
});

test("T4 caught-ToolError: inside the program a failed call throws ToolError with the same fields", async () => {
  const r = await t.run(`try { await stubA.fail({ reason: "x" }); return "no"; } catch (e) {\n  const te = e as ToolError;\n  return { isToolError: e instanceof ToolError, code: te.code, tool: te.where.tool, program: te.where.program, fix: te.fix, retryable: te.retryable };\n}`);
  assert.equal(r.outcome, "ok");
  assert.deepEqual({ ...r.result, fix: typeof r.result.fix }, { isToolError: true, code: "TG-RUN-007", tool: "stub-a.fail", program: "program:1:19", fix: "string", retryable: false });
});

test("T4 text-form: the error section is the §6 block", async () => {
  const r = await t.cli(["run", "--project", "proj", "--scope", "t"], { stdin: `await stubA.fail({ reason: "nope" });` });
  const block = r.stdout.split("--- error\n")[1] ?? "";
  assert.equal(r.code, 1);
  assert.match(block, /^TG-RUN-007 server error · stub-a\.fail · program:1:\d+\nwhy: Upstream refused: nope\nfix: .+\nretryable: no\n$/);
});

test("T4 sign-in: a missing key is TG-RUN-008 in the catalog, naming where the key goes", async () => {
  const r = await t.cli(["catalog", "--project", "proj", "--json"], { env: { STUB_A_KEY: undefined } });
  const a = r.json.servers.find((/** @type {any} */ s) => s.name === "stub-a");
  assert.equal(a.status, "sign-in needed");
  assert.equal(a.code, "TG-RUN-008");
  assert.match(a.fix, /set STUB_A_KEY/);
});

test("T4 sign-in: a key the server refuses is TG-RUN-008 at the call", async () => {
  assert.equal((await t.run(`return 1;`)).outcome, "ok"); // the catalog is built with the good key
  const r = await t.run(`return await stubHttp.lookup({ name: "x" });`, { env: { STUB_HTTP_KEY: "fake-wrong-key-00000000000000000" } });
  assertShape(r.error);
  assert.equal(r.error.code, "TG-RUN-008");
  assert.equal(r.error.where.tool, "stub-http.lookup");
  assert.match(r.error.fix, /STUB_HTTP_KEY/);
});

test("T4 not-offered: a server that cannot sign in is absent, and the type error says why", async () => {
  const r = await t.run(`return await stubHttp.lookup({ name: "x" });`, { env: { STUB_HTTP_KEY: undefined } });
  assert.equal(r.error?.code, "TG-RUN-001");
  assert.match(r.error?.fix ?? "", /stub-http is not offered for this project: sign-in needed \(TG-RUN-008\)\. set STUB_HTTP_KEY/);
});

test("T4 unreachable: a server that is down is TG-RUN-011, retryable for a read", async () => {
  assert.equal((await t.run(`return 1;`)).outcome, "ok"); // the catalog is built while the server is up
  await t.http.close();
  const r = await t.run(`return await stubHttp.lookup({ name: "x" });`);
  assertShape(r.error);
  assert.equal(r.error.code, "TG-RUN-011");
  assert.equal(r.error.where.tool, "stub-http.lookup");
  assert.match(r.error.why, /pinned 1\.0\.0/);
  assert.equal(r.error.retryable, true);
});
