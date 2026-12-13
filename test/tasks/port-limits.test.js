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

test("AC5 a port result under the cap reaches the program", async () => {
  const r = await t.run(`return (await host.big({ chars: 1000 }) as any).text.length;`);
  assert.equal(r.result, 1000);
});
