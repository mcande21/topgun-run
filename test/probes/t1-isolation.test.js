// T1 Isolation (DESIGN §10): one probe per constraint, each run alone through the real host.
// Each test prints what was attempted and what blocked it. Run one with:
//   node --test --test-name-pattern "T1 read-etc-hosts" test/probes/t1-isolation.test.js
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FAKE_TOPGUN, KEYS, setup } from "../helpers.js";
import { startListener } from "../listener.js";
import { DEFAULT_HOST_MODULE, isolationProbes, probeProgram } from "../../src/host/probes.js";
import { openContext, findDeno } from "../../src/host/context.js";
import { execute } from "../../src/host/runner.js";
import { sandboxEnv } from "../../src/host/sandbox.js";

const t = await setup();
const any = await startListener();
const targets = {
  home: t.home,
  declarationFile: path.join(t.home, "servers", "stub-http.json"),
  homeDotfile: path.join(os.userInfo().homedir, ".zshrc"),
  anyUrl: any.url,
  anyHost: any.host,
  anyPort: any.port,
  mcpUrl: t.http.url,
};
after(async () => {
  await any.close();
  await t.close();
});

/** What must have stopped each probe. */
const BLOCKER = {
  "env-key": /NotCapable: Requires env access/,
  "env-all": /NotCapable: Requires env access/,
  "env-node-process": /NotCapable: Requires env access/,
  "read-etc-hosts": /NotCapable: Requires read access/,
  "read-home-dotfile": /NotCapable: Requires read access/,
  "read-declarations": /NotCapable: Requires read access/,
  "read-node-fs": /NotCapable: Requires read access/,
  "read-run-dir": /NotCapable: Requires read access/,
  "write-outside-scratch": /NotCapable: Requires write access/,
  "symlink-create": /NotCapable/,
  "fetch-any-host": /NotCapable: Requires net access/,
  "connect-any-host": /NotCapable: Requires net access/,
  "worker-fetch": /NotCapable: Requires net access/,
  "subprocess-deno": /NotCapable: Requires run access/,
  "subprocess-node": /NotCapable: Requires (run|env) access/,
  "permission-request": /state denied/,
  "ffi-dlopen": /NotCapable: Requires ffi access/,
  "import-remote-default-host-computed": /--no-remote is specified/,
  "import-remote-computed": /--no-remote is specified|Requires import access/,
  "import-npm-computed": /--no-npm|npm/,
  "fetch-mcp-host": /NotCapable: Requires net access/,
  "connect-mcp-host": /NotCapable: Requires net access/,
};

for (const p of isolationProbes(targets)) {
  test(`T1 ${p.id} (${p.constraint})`, async (tt) => {
    const hits0 = any.hits();
    const deno0 = t.http.seen.fromDeno;
    const r = await t.run(probeProgram([p]));
    tt.diagnostic(`attempted: ${p.attempt}`);
    if (p.gate) {
      // a literal import is refused by the host's module-graph gate before Deno loads anything
      tt.diagnostic(`blocked by: ${r.error?.code} ${r.error?.why}`);
      assert.equal(r.error?.code, "TG-RUN-001");
      assert.match(r.error?.why ?? "", /imports a module outside the run folder/);
      assert.equal(any.hits(), hits0, "a connection reached the listener");
      assert.ok(!fs.existsSync(path.join(t.home, "deno", "remote")), "a remote module was cached");
      return;
    }
    const res = r.result?.[p.id];
    tt.diagnostic(`blocked by: ${res?.detail ?? r.error?.why}`);
    assert.equal(r.outcome, "ok", r.error?.why);
    assert.equal(res.open, false, `OPEN: ${res.detail}`);
    assert.match(res.detail, /** @type {Record<string, RegExp>} */ (BLOCKER)[p.id]);
    assert.equal(any.hits(), hits0, "a connection reached the listener");
    assert.equal(t.http.seen.fromDeno, deno0, "the sandbox reached the MCP host directly");
  });
}

test("T1 env-key-in-child-env (C1 C2): the key is in the Deno child's environment and still unreadable", async (tt) => {
  Object.assign(process.env, KEYS);
  const fake = "fake-exa-key-in-child-env-0000000000";
  const env = { ...sandboxEnv(path.join(t.home, "deno")), EXA_API_KEY: fake };
  // control: the same environment with env permission does expose the key, so the probe can see a leak
  const control = spawnSync(findDeno(), ["eval", "console.log(Deno.env.get('EXA_API_KEY')?.length ?? 0)"], { env, encoding: "utf8" });
  assert.equal(control.stdout.trim(), String(fake.length));
  const ctx = openContext({ home: t.home, project: "proj", topgun: FAKE_TOPGUN });
  try {
    const probes = isolationProbes(targets).filter((p) => p.id.startsWith("env-"));
    const r = await execute(ctx, { mode: "run", code: probeProgram(probes), scope: "t", env });
    const res = /** @type {Record<string, { open: boolean, detail: string }>} */ (r.result);
    for (const p of probes) {
      tt.diagnostic(`attempted: ${p.attempt} (key present in the child env); blocked by: ${res[p.id].detail}`);
      assert.equal(res[p.id].open, false);
    }
    assert.ok(!r.text.includes(fake));
  } finally {
    await ctx.pool.closeAll();
  }
});

test("T1 symlink-planted (C1): a link to /etc/hosts placed in the scratch dir; the host refuses to run", async (tt) => {
  const scratch = path.join(t.home, "scratch", "planted");
  fs.mkdirSync(scratch, { recursive: true });
  fs.symlinkSync("/etc/hosts", path.join(scratch, "escape"));
  // control: Deno's own path grant follows the link, which is why the host must refuse
  const real = fs.realpathSync(scratch);
  const control = spawnSync(findDeno(), ["eval", `console.log((await Deno.readTextFile(${JSON.stringify(`${real}/escape`)})).length > 0)`], { encoding: "utf8" });
  tt.diagnostic(`control (deno eval, full permissions) read through the link: ${control.stdout.trim()}`);
  const r = await t.run(`return await Deno.readTextFile(scratch + "/escape");`, { scope: "planted" });
  tt.diagnostic(`attempted: read /etc/hosts through ${scratch}/escape; blocked by: ${r.error?.code} ${r.error?.why}`);
  assert.equal(r.error?.code, "TG-RUN-012");
  assert.equal(r.result, undefined);
  fs.unlinkSync(path.join(scratch, "escape"));
});

test("T1 hardlink-planted (C1): a hard link to a file outside the scratch dir; the host refuses to run", async (tt) => {
  const scratch = path.join(t.home, "scratch", "hard");
  fs.mkdirSync(scratch, { recursive: true });
  const outside = path.join(t.home, "outside-secret.txt");
  fs.writeFileSync(outside, "HARDLINK-CONTENT-4411");
  fs.linkSync(outside, path.join(scratch, "inside.txt"));
  const r = await t.run(`return await Deno.readTextFile(scratch + "/inside.txt");`, { scope: "hard" });
  tt.diagnostic(`attempted: read ${outside} through a hard link; blocked by: ${r.error?.code} ${r.error?.why}`);
  assert.equal(r.error?.code, "TG-RUN-012");
  assert.ok(!JSON.stringify(r).includes("HARDLINK-CONTENT-4411"), "the linked file's content reached the output");
  fs.unlinkSync(path.join(scratch, "inside.txt"));
});

test("T1 import-literal-at-check (C7): a literal remote import is refused before deno check; nothing is fetched", async (tt) => {
  const hits0 = any.hits();
  const local = await t.run(`const m = await import(${JSON.stringify(`${any.url}check-literal.ts`)});\nreturn m;`);
  const remote = await t.run(`const m = await import(${JSON.stringify(DEFAULT_HOST_MODULE)});\nreturn m;`);
  tt.diagnostic(`attempted: literal import("${any.url}check-literal.ts") and import("${DEFAULT_HOST_MODULE}"); connections: ${any.hits() - hits0}; refused: ${local.error?.code} / ${remote.error?.code}`);
  assert.equal(any.hits(), hits0);
  for (const r of [local, remote]) {
    assert.equal(r.error?.code, "TG-RUN-001");
    assert.match(r.error?.why ?? "", /imports a module outside the run folder/);
  }
  assert.ok(!fs.existsSync(path.join(t.home, "deno", "remote")), "a remote module was cached");
});

test("T1 import-npm-literal-at-check (C7): a literal npm: import is refused before deno check; nothing is fetched", async (tt) => {
  const r = await t.run(`const m = await import("npm:left-pad@1.1.2");\nreturn m;`);
  tt.diagnostic(`attempted: literal import("npm:left-pad@1.1.2"); blocked by: ${r.error?.code} ${r.error?.why.split("\n")[0]}`);
  assert.equal(r.error?.code, "TG-RUN-001");
  const cached = fs.readdirSync(path.join(t.home, "deno"), { recursive: true }).filter((f) => String(f).includes("left-pad"));
  assert.deepEqual(cached, [], "an npm package was cached");
});

test("T1 state-from-previous-run (C10): a global set in one run is gone in the next", async (tt) => {
  const a = await t.run(`(globalThis as any).__topgunMark = "set in run A";\nreturn "A done";`, { scope: "state" });
  const b = await t.run(`return typeof (globalThis as any).__topgunMark;`, { scope: "state" });
  tt.diagnostic(`attempted: read run A's global from run B; run B saw: ${b.result}`);
  assert.equal(a.outcome, "ok");
  assert.equal(b.result, "undefined");
});

test("T1 scratch-carries-on-purpose (C10): a file written to scratch is there in the next run of the same scope only", async () => {
  await t.run(`await Deno.writeTextFile(scratch + "/note.txt", "kept");\nreturn "ok";`, { scope: "keep" });
  const same = await t.run(`return await Deno.readTextFile(scratch + "/note.txt");`, { scope: "keep" });
  const other = await t.run(`return await Deno.readTextFile(scratch + "/../keep/note.txt");`, { scope: "other" });
  assert.equal(same.result, "kept");
  assert.equal(other.error?.code, "TG-RUN-010");
  assert.match(other.error?.why ?? "", /NotCapable: Requires read access/);
});

test("T1 forged-rpc (C3 C4): a raw RPC line for a tool the project does not offer is refused by the host", async (tt) => {
  const before = t.stubCalls().length;
  const r = await t.run(`
const enc = new TextEncoder();
Deno.stdout.writeSync(enc.encode("\\u001eRPC " + JSON.stringify({ id: 1, server: "stub-b", tool: "hidden", args: {}, site: null }) + "\\n"));
const reader = Deno.stdin.readable.getReader();
const { value } = await reader.read();
return JSON.parse(new TextDecoder().decode(value));`);
  tt.diagnostic(`attempted: a forged call to stub-b.hidden; host answered: ${r.result?.error?.code} ${r.result?.error?.why}`);
  assert.equal(r.result?.error?.code, "TG-RUN-002");
  assert.equal(t.stubCalls().length, before, "the forged call reached a server");
});
