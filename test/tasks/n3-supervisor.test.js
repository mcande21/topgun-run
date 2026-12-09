// REVIEW-2 N3: if the supervisor dies or is frozen, the host still kills the Deno child: it knows the
// child's pid (the supervisor reports it) and kills it when the supervisor exits early and at the deadline.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setup } from "../helpers.js";

const t = await setup();
after(() => t.close());

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
/** pids of processes whose command holds `word` and names this scope's scratch dir @param {string} word @param {string} scope */
const pids = (word, scope) =>
  execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" })
    .split("\n")
    .filter((l) => l.includes(word) && l.includes(`${t.home}/scratch/${scope}`))
    .map((l) => Number(l.trim().split(/\s+/)[0]));
/** @param {string} scope */
const reap = (scope) => {
  for (const p of [...pids("supervisor.js", scope), ...pids("deno", scope)]) {
    try { process.kill(p, "SIGCONT"); } catch {}
    try { process.kill(p, "SIGKILL"); } catch {}
  }
};
/** @param {string} scope */
async function waitFor(scope) {
  for (let i = 0; i < 100 && pids("supervisor.js", scope).length === 0; i++) await sleep(100);
  for (let i = 0; i < 100 && pids("deno run", scope).length === 0; i++) await sleep(100);
}

test("N3 supervisor SIGKILL mid-run: the host kills the Deno child at once", async (tt) => {
  const scope = "sup-kill";
  const run = t.run("for (;;) {}", { scope, timeout: 60000 });
  try {
    await waitFor(scope);
    const [sup] = pids("supervisor.js", scope);
    assert.ok(sup, "no supervisor");
    process.kill(sup, "SIGKILL");
    await sleep(1500);
    const left = pids("deno run", scope);
    tt.diagnostic(`Deno left 1.5 s after the supervisor was killed: ${left.length}`);
    assert.deepEqual(left, []);
    const r = await run;
    assert.notEqual(r.outcome, "ok");
  } finally {
    reap(scope);
  }
});

test("N3 supervisor frozen (SIGSTOP): the host kills the Deno child at the deadline", async (tt) => {
  const scope = "sup-stop";
  const run = t.run("for (;;) {}", { scope, timeout: 2000 });
  try {
    await waitFor(scope);
    const [sup] = pids("supervisor.js", scope);
    process.kill(sup, "SIGSTOP");
    const r = await run;
    await sleep(500);
    const left = pids("deno run", scope);
    tt.diagnostic(`${r.error?.code}; Deno left after the deadline: ${left.length}`);
    assert.equal(r.error?.code, "TG-RUN-005");
    assert.deepEqual(left, []);
  } finally {
    reap(scope);
  }
});
