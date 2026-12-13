// TG-279 AC5: a port result over the per-call cap is refused and never reaches the program; person
// verbs stay refused before any call is sent.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "../helpers.js";

const t = await setup({ checks: false });
after(() => t.close());

test("AC5 a port result over the cap is refused with TG-RUN-009, naming the size and the cap", async () => {
  const r = await t.run(`
    try {
      const v = await host.big({ chars: 2_100_000 });
      return { got: JSON.stringify(v).length };
    } catch (e: any) {
      return { code: e.code, why: e.why };
    }`);
  assert.equal(r.outcome, "ok", JSON.stringify(r.error));
  assert.equal(r.result.code, "TG-RUN-009");
  assert.equal(r.result.got, undefined, "the program got the result");
  assert.match(r.result.why, /2100\d{3} bytes/);
  assert.match(r.result.why, /2000000/);
});

test("AC5 the cap counts bytes: a result under the cap in characters but over it in bytes is refused", async () => {
  const r = await t.run(`
    try {
      const v = await host.big({ chars: 1_100_000, letter: "é" });
      return { got: JSON.stringify(v).length };
    } catch (e: any) {
      return { code: e.code, why: e.why };
    }`);
  assert.equal(r.outcome, "ok", JSON.stringify(r.error));
  assert.equal(r.result.code, "TG-RUN-009");
  assert.match(r.result.why, /2200\d{3} bytes/);
});

test("AC5 a port result under the cap reaches the program", async () => {
  const r = await t.run(`return (await host.big({ chars: 1000 }) as any).text.length;`);
  assert.equal(r.result, 1000);
});

test("AC5 a person verb is refused with TG-RUN-004 before any call, and the fix names the command with the project", async () => {
  const before = t.portCalls().length;
  const r = await t.run(`return await host.crMerge({ id: 7 });`);
  assert.equal(r.error?.code, "TG-RUN-004");
  assert.equal(t.portCalls().length, before, "a port call was made");
  assert.match(r.error.fix, /topgun host cr_merge --json --project proj\b/);
});

test("AC5 a quote in a person verb's input cannot end the quoted input of the command the person runs", async () => {
  const r = await t.run(`return await host.crMerge({ id: 7, note: "'; touch pwned; echo '" } as any);`);
  assert.equal(r.error?.code, "TG-RUN-004");
  const quoted = r.error.fix.slice(r.error.fix.indexOf("<<< ") + 4);
  // the shell reads '...' up to the next quote: the input must be quoted pieces and \' only, one word that reads back to the JSON
  assert.match(quoted, /^(?:'[^']*'|\\')+$/, `the shell reads more than one quoted word: ${quoted}`);
  const word = [...quoted.matchAll(/'([^']*)'|\\'/g)].map((m) => m[1] ?? "'").join("");
  assert.deepEqual(JSON.parse(word), { id: 7, note: "'; touch pwned; echo '" });
});
