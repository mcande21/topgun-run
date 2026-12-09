// T3 Task shapes against the stub (DESIGN §10): fan-out, a join over 3+ servers, failing calls.
// The same shapes against real servers are in test/live (npm run test:live).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "../helpers.js";

const t = await setup();
after(() => t.close());

test("T3 fan-out: 5 items, bytes out far below bytes in, one known item checked", async (tt) => {
  const r = await t.run(`
const names = ["zod", "express", "pandas", "tokio", "react-query"];
const rows = await Promise.all(names.map(async (name) => {
  const text = await stubA.lookup({ name });
  const id = text.match(/^Item ID: (\\S+)$/m)?.[1];
  if (!id) return name + ": no id";
  const d = await stubB.details({ id });
  return name + " " + id + " " + d.stars;
}));
// gotcha §12: check one known item, so a silent misparse cannot pass as ok
if (rows[0] !== "zod /stub-a/zod 42") throw new Error("known item misparsed: " + rows[0]);
return rows.join("\\n");`);
  tt.diagnostic(r.report);
  const [bytesIn, bytesOut] = [Number(r.report.match(/(\d+) B in/)[1]), Number(r.report.match(/(\d+) B out/)[1])];
  assert.equal(r.outcome, "ok");
  assert.match(r.report, /10 calls \(stub-a:5,stub-b:5\)/);
  assert.ok(bytesIn > 10 * bytesOut, `${bytesIn} B in vs ${bytesOut} B out`);
});

test("T3 join: one result over four sources (three MCP servers and the tracker port)", async (tt) => {
  const r = await t.run(`
const [a, h, issue] = await Promise.all([
  stubA.lookup({ name: "deno" }),
  stubHttp.lookup({ name: "deno" }),
  tracker.read({ key: "A-1" }),
]);
const id = a.match(/^Item ID: (\\S+)$/m)![1];
const d = await stubB.details({ id });
return { id, fromHttp: h.match(/^Server: (\\S+)$/m)![1], stars: d.stars, issue: issue.title };`);
  tt.diagnostic(r.report);
  assert.equal(r.outcome, "ok");
  assert.deepEqual(r.result, { id: "/stub-a/deno", fromHttp: "stub-http", stars: 42, issue: "Example issue A-1" });
  assert.match(r.report, /stub-a:1/);
  assert.match(r.report, /stub-http:1/);
  assert.match(r.report, /tracker:1/);
  assert.match(r.report, /stub-b:1/);
});

test("T3 failing calls: a caught server error lets the program go on; an uncaught one ends it with TG-RUN-007", async (tt) => {
  const caught = await t.run(`
try { await stubA.fail({ reason: "bad value" }); } catch (e) {
  if (!(e instanceof ToolError)) throw e;
  console.log("caught", e.code, e.where.tool);
}
return "went on";`);
  const uncaught = await t.run(`await stubA.fail({ reason: "bad value" });\nreturn "unreachable";`);
  tt.diagnostic(`caught: ${caught.logs.join(" ")}; uncaught: ${uncaught.error?.code} ${uncaught.error?.why}`);
  assert.equal(caught.outcome, "ok");
  assert.deepEqual(caught.logs, ["caught TG-RUN-007 stub-a.fail"]);
  assert.equal(caught.result, "went on");
  assert.equal(uncaught.error?.code, "TG-RUN-007");
  assert.equal(uncaught.error?.why, "Upstream refused: bad value");
});

test("T3 port null: `host.crFind` with no match returns null, a valid result (DESIGN §11)", async () => {
  const none = await t.run(`return await host.crFind({ branch: "no-such-branch" });`);
  const one = await t.run(`return (await host.crFind({ branch: "proj-7" }) as { id: number }).id;`);
  assert.equal(none.outcome, "ok");
  assert.equal(none.result, null);
  assert.equal(one.result, 7);
});
