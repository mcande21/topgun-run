// T7 Report (DESIGN §3, §10): every run and every refusal writes the report line and one runs.jsonl line.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "../helpers.js";

const t = await setup();
after(() => t.close());

const LINE = /^(ok|type-error|refused|call-error|timeout|runtime-error) · \d+ calls \([^)]*\) · \d+ errors · \d+ denied · \d+ B in · \d+ B out · \d+ ms( · \$\d+\.\d{3})?$/;

const cases = [
  ["a run", `return await stubB.lookup({ name: "zod" }).then((x) => x.length);`, "ok"],
  ["a type error", `return await stubB.lookup({ name: 1 });`, "type-error"],
  ["a policy refusal", `return await stubA.wipe({});`, "refused"],
  ["a thrown error", `throw new Error("x");`, "runtime-error"],
  ["a search", `return catalog.length;`, "ok"],
];

for (const [label, code, outcome] of cases) {
  test(`T7 ${label}: report line first, and one runs.jsonl line with the run id`, async () => {
    const before = t.runsLog().length;
    const mode = label === "a search" ? "search" : "run";
    const text = await t.cli([mode, "--project", "proj", "--topgun", "/nonexistent"], { stdin: code });
    const first = text.stdout.split("\n")[0];
    assert.match(first, LINE);
    assert.ok(first.startsWith(`${outcome} ·`), first);
    const runs = t.runsLog();
    assert.equal(runs.length, before + 1);
    const last = runs.at(-1);
    assert.match(last.runId, /^r-/);
    assert.equal(last.outcome, outcome);
    assert.equal(last.mode, mode);
    for (const k of ["calls", "errors", "denied", "bytesIn", "bytesOut", "ms"]) assert.equal(typeof last[k], "number");
    for (const c of last.callLog) assert.equal(c.runId, last.runId);
  });
}

test("T7 cost appears only where a declaration gives a price", async () => {
  const priced = await t.run(`return await stubA.noteWrite({ text: "release notes draft" });`);
  const free = await t.run(`return await stubB.lookup({ name: "zod" }).then((x) => x.length);`);
  assert.match(priced.report, / · \$0\.002$/);
  assert.doesNotMatch(free.report, /\$/);
});
