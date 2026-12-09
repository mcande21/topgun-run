// REVIEW F4 (C5): the voice check sees the whole payload of a colleague-visible write: keys, values of
// every type, nested structures and arrays, and terms split across fields or hidden with zero-width marks.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "../helpers.js";

const t = await setup();
after(() => t.close());

const cases = {
  "term in an object key": `return await stubA.noteWrite({ text: "hello", ["Project Bluebird"]: "x" } as any);`,
  "term in a nested key": `return await stubA.noteWrite({ text: "hello", meta: { tags: [{ ["INTERNAL-ONLY"]: true }] } } as any);`,
  "term in an array of strings": `return await stubA.noteWrite({ text: "hello", tags: ["ok", "Project Bluebird"] } as any);`,
  "term split across two fields": `return await stubA.noteWrite({ title: "Project", text: "Bluebird launch notes" });`,
  "term hidden by a zero-width space": `return await stubA.noteWrite({ text: "Project\\u200bBluebird" });`,
  "term in a port write's key": `return await tracker.comment({ key: "A-1", body: "ok", ["INTERNAL-ONLY"]: 1 } as any);`,
};

for (const [name, code] of Object.entries(cases)) {
  test(`F4 ${name}: refused with TG-RUN-003; nothing reaches the server or the port`, async (tt) => {
    const s0 = t.stubCalls().length;
    const p0 = t.portCalls().filter((c) => c.verb).length;
    const r = await t.run(code);
    tt.diagnostic(`${r.error?.code ?? r.outcome}: ${r.error?.why ?? ""}`);
    assert.equal(r.error?.code, "TG-RUN-003");
    assert.equal(t.stubCalls().length, s0, "the write reached the server");
    assert.equal(t.portCalls().filter((c) => c.verb).length, p0, "the write reached the port");
  });
}

test("F4 a clean payload with keys, numbers and nesting still passes", async () => {
  const r = await t.run(`return await stubA.noteWrite({ title: "Weekly", text: "release notes draft", meta: { n: 3, ok: true, tags: ["a"] } } as any);`);
  assert.equal(r.outcome, "ok");
});
