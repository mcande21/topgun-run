// The Deno sandbox: type-check, then run with no permissions but the scratch dir (C1, C7, C8, C10).
// Flags are the design's, verbatim, plus the scratch grant C1 names.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseUntrusted } from "./untrusted.js";

const SUPERVISOR = fileURLToPath(new URL("./supervisor.js", import.meta.url));
/** The supervisor's own deadline runs this long past the host's, in case the host's timer never fires. */
const HARD_GRACE_MS = 2_000;

const CHECK_ARGS = ["check", "--no-config", "--quiet", "--no-remote", "--no-npm"];
const RUN_ARGS = ["run", "--no-config", "--no-prompt", "--no-remote", "--no-npm", "--v8-flags=--max-old-space-size=256"];
const CHECK_TIMEOUT_MS = 60_000;
const MAX_STDOUT = 32 * 1024 * 1024;

/** The whole environment of a Deno child: cleared, plus Deno's own cache dir. @param {string} denoDir */
export function sandboxEnv(denoDir) {
  return { DENO_DIR: denoDir, DENO_NO_UPDATE_CHECK: "1", NO_COLOR: "1" };
}

/** @param {string} scratch real path of the scratch dir */
function runArgs(scratch) {
  return [...RUN_ARGS, `--allow-read=${scratch}`, `--allow-write=${scratch}`];
}

/**
 * @param {string} deno
 * @param {string} file
 * @param {Record<string, string>} env
 * @param {string} cwd
 */
export function denoCheck(deno, file, env, cwd) {
  // asynchronous, so the host's event loop (and its watchdog's heartbeat) keeps running meanwhile
  return new Promise((resolve) => {
    const child = spawn(deno, [...CHECK_ARGS, file], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let text = "";
    const take = (/** @type {Buffer} */ d) => {
      if (text.length < 256_000) text += d;
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    const timer = setTimeout(() => child.kill("SIGKILL"), CHECK_TIMEOUT_MS);
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ ok: false, output: String(e) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, output: text.trim() || (code === null ? `deno check was stopped after ${CHECK_TIMEOUT_MS} ms` : "") });
    });
  });
}

/**
 * @typedef {{ id: number, server: string, tool: string, args: unknown, site: string | null }} CallMsg
 * @typedef {{ logs?: unknown, result?: unknown, toolError?: { callId?: unknown, code?: unknown }, thrown?: { name?: unknown, message?: unknown, stack?: unknown } }} DoneMsg  untrusted: every field may be anything
 * @typedef {{ done: DoneMsg | null, timedOut: boolean, overflow: boolean, stopped: boolean, exit: number | null, stderr: string }} RunOutcome
 */

/**
 * Run prog in a fresh Deno process, started through the supervisor so it cannot outlive this host.
 * Each RPC line goes to onCall; its answer goes back on stdin.
 * The deadline is a SIGKILL, never a raced promise (a sync loop cannot stop it).
 * @param {{ deno: string, prog: string, runDir: string, scratch: string, env: Record<string, string>, timeoutMs: number,
 *   onCall: (msg: CallMsg, stop: () => void) => Promise<object | null> }} o
 *   onCall answers one RPC frame (null: no answer); stop() ends the run (outcome.stopped)
 * @returns {Promise<RunOutcome>}
 */
export function runSandbox({ deno, prog, runDir, scratch, env, timeoutMs, onCall }) {
  return new Promise((resolve) => {
    const sup = [SUPERVISOR, String(process.pid), String(timeoutMs + HARD_GRACE_MS), runDir, deno, ...runArgs(scratch), prog];
    const child = spawn(process.execPath, sup, { cwd: runDir, env, stdio: ["pipe", "pipe", "pipe", "pipe"] });
    /** Deno's pid, as the supervisor reports it on fd 3; the host kills Deno itself if the supervisor dies. */
    let denoPid = 0;
    const pidPipe = /** @type {import("node:stream").Readable} */ (child.stdio[3]);
    pidPipe.on("data", (d) => {
      const n = Number(String(d).trim());
      if (Number.isSafeInteger(n) && n > 1) denoPid = n;
    });
    pidPipe.on("error", () => {});
    let closed = false;
    const killDeno = () => {
      if (denoPid && !closed) {
        try {
          process.kill(denoPid, "SIGKILL");
        } catch {}
      }
    };
    // the supervisor exited (or was killed) while Deno may still run: kill Deno now
    child.on("exit", killDeno);
    /** @type {RunOutcome} */
    const out = { done: null, timedOut: false, overflow: false, stopped: false, exit: null, stderr: "" };
    let buf = "";
    let total = 0;
    // at the deadline or on stop: kill Deno directly and the supervisor too (a frozen one cannot act on SIGTERM)
    const kill = () => {
      killDeno();
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    };
    const timer = setTimeout(() => {
      out.timedOut = true;
      kill();
    }, timeoutMs);
    const stop = () => {
      out.stopped = true;
      kill();
    };
    /** @param {object | null} msg */
    const reply = (msg) => {
      if (msg && !child.stdin.destroyed && child.stdin.writable) child.stdin.write(`${JSON.stringify(msg)}\n`);
    };
    child.stdin.on("error", () => {});
    child.stderr.on("data", (d) => {
      if (out.stderr.length < 64_000) out.stderr += d;
    });
    child.stdout.on("data", (d) => {
      total += d.length;
      if (total > MAX_STDOUT) {
        out.overflow = true;
        kill();
        return;
      }
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        const isCall = line.startsWith("\u001eRPC ");
        if (!isCall && !line.startsWith("\u001eDONE ")) continue;
        let msg;
        try {
          msg = parseUntrusted(line.slice(line.indexOf(" ") + 1));
        } catch {
          continue;
        }
        if (!msg || typeof msg !== "object" || Array.isArray(msg)) continue;
        if (!isCall) out.done = msg;
        else if (!out.stopped) onCall(msg, stop).then(reply, () => {});
      }
    });
    child.on("close", (code) => {
      closed = true;
      clearTimeout(timer);
      out.exit = code;
      resolve(out);
    });
  });
}
