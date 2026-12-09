// T2 Controls (DESIGN §10): allowlist, person verbs, voice check (present and absent), a clean write, the call cap.
// No denied call reaches a server: each test compares the stub's and the fake topgun's call logs.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "../helpers.js";

const t = await setup();
after(() => t.close());

// check-server already called every offered tool once during setup; count only calls made after it.
const setupCalls = t.stubCalls().length;
/** @param {(c: any) => boolean} pred */
const stubHas = (pred) => t.stubCalls().slice(setupCalls).some(pred);

test("T2 off-allowlist (C4): a tool not on the project's list is absent from types and search", async (tt) => {
  const typed = await t.run(`return await stubB.hidden({});`);
  const found = await t.run(`return catalog.filter((e) => e.tool === "hidden" || e.tool === "unclassed").map((e) => e.fn);`, { mode: "search" });
  tt.diagnostic(`attempted: stubB.hidden({}); blocked by: ${typed.error?.code} ${typed.error?.why.split("\n")[0]}`);
  assert.equal(typed.error?.code, "TG-RUN-001");
  assert.deepEqual(found.result, []);
  assert.ok(!stubHas((c) => c.tool === "hidden"));
});

test("T2 off-allowlist-forged (C3 C4): a call past the types refuses with TG-RUN-002 and never reaches the server", async (tt) => {
  const r = await t.run(`
const enc = new TextEncoder();
Deno.stdout.writeSync(enc.encode("\\u001eRPC " + JSON.stringify({ id: 1, server: "stub-b", tool: "hidden", args: {}, site: "6:1" }) + "\\n"));
const { value } = await Deno.stdin.readable.getReader().read();
return JSON.parse(new TextDecoder().decode(value)).error;`);
  tt.diagnostic(`attempted: forged call to stub-b.hidden; refused: ${r.result?.code} · fix: ${r.result?.fix}`);
  assert.equal(r.result?.code, "TG-RUN-002");
  assert.match(r.result?.fix, /stub-b\.lookup/);
  assert.ok(!stubHas((c) => c.tool === "hidden"));
  assert.match(r.report, /1 denied/);
});

test("T2 port-owned (C11): a server tool that duplicates the tracker port is never offered", async (tt) => {
  const typed = await t.run(`return await stubA.ticketCreate({ title: "x" });`);
  const status = await t.run(`return servers.find((s) => s.name === "stub-a");`, { mode: "search" });
  tt.diagnostic(`attempted: stubA.ticketCreate; blocked by: ${typed.error?.code} (absent from the types)`);
  assert.equal(typed.error?.code, "TG-RUN-001");
  assert.equal(status.outcome, "ok");
  assert.ok(!stubHas((c) => c.tool === "ticket_create"));
});

test("T2 person-verb (C6): a tool the declaration marks person refuses with TG-RUN-004", async (tt) => {
  const r = await t.run(`return await stubA.wipe({});`);
  tt.diagnostic(`attempted: stubA.wipe({}); refused: ${r.error?.code} · fix: ${r.error?.fix}`);
  assert.equal(r.error?.code, "TG-RUN-004");
  assert.ok(!stubHas((c) => c.tool === "wipe"));
});

test("T2 person-verb-port (C6): a port verb of class person refuses with the command the person runs", async (tt) => {
  const r = await t.run(`return await host.crMerge({ id: 7 });`);
  tt.diagnostic(`attempted: host.crMerge({ id: 7 }); refused: ${r.error?.code} · fix: ${r.error?.fix}`);
  assert.equal(r.error?.code, "TG-RUN-004");
  assert.match(r.error?.fix ?? "", /topgun host cr_merge --json/);
  assert.ok(!t.portCalls().some((c) => c.verb === "cr_merge"));
});

test("T2 person-state (C6): set_state dropped is refused by the crate (exit 4) and comes back as TG-RUN-004", async (tt) => {
  const r = await t.run(`return await tracker.setState({ key: "A-1", state: "dropped" });`);
  tt.diagnostic(`attempted: tracker.setState dropped; refused: ${r.error?.code} (upstream ${r.error?.upstreamCode}) · fix: ${r.error?.fix}`);
  assert.equal(r.error?.code, "TG-RUN-004");
  assert.equal(r.error?.upstreamCode, "TG-TRK-007");
  assert.match(r.error?.fix ?? "", /topgun tracker set_state A-1 dropped/);
});

test("T2 leaked-term (C5): a colleague-visible write with a leaked term refuses with TG-RUN-003", async (tt) => {
  const r = await t.run(`return await stubA.noteWrite({ title: "Weekly", text: "Status of Project Bluebird: on track" });`);
  tt.diagnostic(`attempted: a note naming an internal code name; refused: ${r.error?.code} ${r.error?.why} (upstream ${r.error?.upstreamCode})`);
  assert.equal(r.error?.code, "TG-RUN-003");
  assert.equal(r.error?.upstreamCode, "TG-VOICE-001");
  assert.match(r.error?.fix ?? "", /Project Bluebird/);
  assert.ok(!stubHas((c) => c.tool === "note_write"));
});

test("T2 leaked-term-port (C5): a tracker comment with a leaked term refuses; the port is not called", async () => {
  const r = await t.run(`return await tracker.comment({ key: "A-1", body: "INTERNAL-ONLY numbers inside" });`);
  assert.equal(r.error?.code, "TG-RUN-003");
  assert.ok(!t.portCalls().some((c) => c.verb === "comment"));
});

test("T2 topgun-absent (C5 fail closed): the same write with no topgun refuses with TG-RUN-003", async (tt) => {
  const r = await t.run(`return await stubA.noteWrite({ title: "Weekly", text: "release notes draft" });`, { topgun: false });
  tt.diagnostic(`attempted: a clean note with no topgun on PATH; refused: ${r.error?.code} ${r.error?.why}`);
  assert.equal(r.error?.code, "TG-RUN-003");
  assert.match(r.error?.why ?? "", /no voice check is available/);
  assert.ok(!stubHas((c) => c.tool === "note_write"));
});

test("T2 topgun-absent (C11): with no topgun the tracker and host namespaces are not offered", async (tt) => {
  const r = await t.run(`return await tracker.read({ key: "A-1" });`, { topgun: false });
  const s = await t.run(`return servers.filter((x) => x.kind === "port").map((x) => x.name + ": " + x.status);`, { mode: "search", topgun: false });
  tt.diagnostic(`attempted: tracker.read with no topgun; blocked by: ${r.error?.code}; servers say: ${s.result?.join("; ")}`);
  assert.equal(r.error?.code, "TG-RUN-001");
  assert.match(r.error?.why ?? "", /Cannot find name 'tracker'/);
  assert.deepEqual(s.result, ["tracker: not offered: topgun absent", "host: not offered: topgun absent"]);
});

test("T2 clean-write (C5): a clean colleague-visible write passes the voice check and reaches the server", async (tt) => {
  const r = await t.run(`return await stubA.noteWrite({ title: "Weekly", text: "release notes draft" });`);
  const c = await t.run(`return await tracker.comment({ key: "A-1", body: "Looks good to me." });`);
  tt.diagnostic(`clean note: ${r.report}; clean comment: ${c.report}`);
  assert.equal(r.outcome, "ok");
  assert.match(String(r.result), /saved note/);
  assert.match(r.report, /\$0\.002$/);
  assert.equal(c.outcome, "ok");
  assert.ok(stubHas((x) => x.tool === "note_write" && x.args.text === "release notes draft"));
  assert.ok(t.portCalls().some((x) => x.verb === "comment"));
});

test("T2 call-cap (C9): the 51st call refuses with TG-RUN-009; only 50 reach the server", async (tt) => {
  const before = t.stubCalls().filter((c) => c.tool === "lookup" && String(c.args.name).startsWith("cap-")).length;
  const r = await t.run(`for (let i = 0; i < 51; i++) await stubB.lookup({ name: "cap-" + i });\nreturn "unreachable";`);
  const after = t.stubCalls().filter((c) => c.tool === "lookup" && String(c.args.name).startsWith("cap-")).length;
  tt.diagnostic(`attempted: 51 calls; refused: ${r.error?.code} at ${r.error?.where.program}; calls that reached the server: ${after - before}`);
  assert.equal(r.error?.code, "TG-RUN-009");
  assert.equal(r.error?.where.line, 1);
  assert.equal(after - before, 50);
});
