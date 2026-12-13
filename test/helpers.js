// Test setup: a temp home with three stub servers declared and checked, a project list, and the CLI.
// Never touches ~/.topgun-run or ~/.topgun: every command gets --home <temp> and HOME=<temp>.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startHttpStub } from "./stub/server.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const BIN = path.join(ROOT, "bin", "topgun-run");
export const STUB = path.join(ROOT, "test", "stub", "server.js");
export const FAKE_TOPGUN = path.join(ROOT, "test", "fake-topgun", "topgun");
/** Fake key values: never real ones. */
export const KEYS = { STUB_A_KEY: "fake-stub-a-key-0123456789abcdef", STUB_HTTP_KEY: "fake-http-key-fedcba9876543210" };

/**
 * The CLI against one home. Async: an HTTP stub in the test process must keep answering.
 * @param {string} home
 * @param {Record<string, string>} env
 */
export function cliFor(home, env) {
  /**
   * @param {string[]} args
   * @param {{ stdin?: string, env?: Record<string, string | undefined>, cwd?: string }} [o]
   * @returns {Promise<{ code: number | null, stdout: string, stderr: string, json: any }>}
   */
  return (args, o = {}) =>
    new Promise((resolve) => {
      const [cmd, ...rest] = args;
      const childEnv = /** @type {Record<string, string>} */ (Object.fromEntries(Object.entries({ ...env, ...(o.env ?? {}) }).filter(([, v]) => v !== undefined)));
      const child = spawn(process.execPath, [BIN, cmd, "--home", home, ...rest], { env: childEnv, cwd: o.cwd, stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (code) => {
        let json = null;
        try {
          json = JSON.parse(stdout);
        } catch {}
        resolve({ code, stdout, stderr, json });
      });
      child.stdin.end(o.stdin ?? "");
    });
}

/** PATH with only node and deno: no `topgun` unless a test passes --topgun. */
export function minimalPath() {
  const dirs = new Set([path.dirname(process.execPath)]);
  for (const d of (process.env.PATH ?? "").split(path.delimiter)) if (d && fs.existsSync(path.join(d, "deno"))) dirs.add(d);
  return [...dirs].join(path.delimiter);
}

const TOOL_DECLS = {
  lookup: { class: "read", hint: "Lines `Item: <name>`, `Item ID: /<server>/<name>`, `Server: <server>`, then filler lines. No soft errors.", probe: { name: "probe" } },
  details: { class: "read" },
  big: { class: "read", hint: "The letter x, `chars` times.", probe: { chars: 10 } },
  echo_key: { class: "read", hint: "`no key shown`, or `my key is <key>` when `echo` is true (a misbehaving server).", probe: {} },
  fail: { class: "read", hint: "`Upstream refused: <reason>` as an error, unless `ok` is true.", probe: { reason: "probe", ok: true } },
  note_write: { class: "colleague-write", price: 0.002 },
  wipe: { class: "person" },
  hidden: { class: "read", hint: "`hidden ran`.", probe: {} },
};

/**
 * @param {string} name
 * @param {object} transport
 * @param {object[]} keys
 */
function declaration(name, transport, keys) {
  const tools = structuredClone(TOOL_DECLS);
  return { name, transport, version: "1.0.0", visibility: name === "stub-http" ? "public" : "company", auth: keys.length ? "key" : "none", keys, portOwned: { tracker: ["ticket_*"] }, tools };
}

/**
 * @param {{ checks?: boolean }} [o] run check-server on each stub (needed before a project offers it)
 */
export async function setup({ checks = true } = {}) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "topgun-run-test-")));
  const stubLog = path.join(home, "stub-calls.jsonl");
  const portLog = path.join(home, "topgun-calls.jsonl");
  fs.writeFileSync(stubLog, "");
  fs.writeFileSync(portLog, "");
  const http = await startHttpStub({ name: "stub-http", key: KEYS.STUB_HTTP_KEY });
  fs.mkdirSync(path.join(home, "servers"), { recursive: true });
  const write = (/** @type {string} */ rel, /** @type {object} */ v) => fs.writeFileSync(path.join(home, rel), JSON.stringify(v, null, 2));
  const stdio = (/** @type {string} */ name) => ({ type: "stdio", command: process.execPath, args: [STUB, name], env: { STUB_LOG: stubLog } });
  write("servers/stub-a.json", declaration("stub-a", stdio("stub-a"), [{ env: "STUB_A_KEY", childEnv: "STUB_KEY" }]));
  write("servers/stub-b.json", declaration("stub-b", stdio("stub-b"), []));
  write("servers/stub-http.json", declaration("stub-http", { type: "http", url: http.url }, [{ env: "STUB_HTTP_KEY", header: "x-api-key" }]));
  /** Write a project's list of servers (the C4 list). @param {string} name @param {object} servers */
  const writeProject = (name, servers) => {
    fs.mkdirSync(path.join(home, "projects", name, "run"), { recursive: true });
    write(`projects/${name}/run/servers.json`, { servers });
  };
  writeProject("proj", {
      "stub-a": { tools: ["lookup", "details", "big", "echo_key", "fail", "note_write", "wipe", "ticket_create"] },
      "stub-b": { tools: ["lookup", "details"] },
      "stub-http": { tools: ["lookup", "details", "echo_key"] },
      tracker: { tools: "*" },
      host: { tools: "*" },
  });

  const env = { PATH: minimalPath(), HOME: home, ...KEYS, FAKE_TOPGUN_LOG: portLog };

  const cli = cliFor(home, env);

  /**
   * `run --json` on the test project: runRaw gives the process result, run the parsed JSON.
   * @typedef {{ topgun?: boolean, timeout?: number, scope?: string, mode?: "run" | "search", env?: Record<string, string | undefined>, cwd?: string }} RunOpts
   */
  const runRaw = (/** @type {string} */ code, /** @type {RunOpts} */ o = {}) => {
    const args = [o.mode ?? "run", "--project", "proj", "--json", "--scope", o.scope ?? "t"];
    if (o.topgun !== false) args.push("--topgun", FAKE_TOPGUN);
    if (o.timeout) args.push("--timeout", String(o.timeout));
    return cli(args, { stdin: code, env: o.env, cwd: o.cwd });
  };
  const run = async (/** @type {string} */ code, /** @type {RunOpts} */ o = {}) => {
    const r = await runRaw(code, o);
    if (!r.json) throw new Error(`no JSON from run (exit ${r.code}): ${r.stderr || r.stdout}`);
    return r.json;
  };

  /** @param {string} file */
  const lines = (file) => fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

  if (checks) {
    for (const s of ["stub-a", "stub-b", "stub-http"]) {
      const r = await cli(["check-server", s, "--json"]);
      if (r.code !== 0) {
        // leave nothing behind when setup fails
        await http.close();
        fs.rmSync(home, { recursive: true, force: true });
        throw new Error(`check-server ${s} failed: ${r.stdout}${r.stderr}`);
      }
    }
  }

  return {
    home,
    env,
    http,
    cli,
    run,
    runRaw,
    writeProject,
    stubCalls: () => lines(stubLog),
    portCalls: () => lines(portLog),
    runsLog: () => lines(path.join(home, "runs.jsonl")),
    close: async () => {
      await http.close();
      fs.rmSync(home, { recursive: true, force: true });
    },
  };
}
