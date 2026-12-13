// What the runner calls in the topgun crate (DESIGN §11, "The JSON contract"). All JSON on stdout, exit 0
// only on outcome ok. Verbs are the specification's (`tracker read`, `host cr_merge`, ...).
//   topgun schema --json                 port types for the `tracker` and `host` namespaces
//   topgun tracker|host <verb> --json    input JSON on stdin; failure: {"error": {code, message, ...}}
//   topgun voice check --json            text on stdin; {ok, code, term, rule, ...}; TG-VOICE-002 is only a warning
// Fail closed: with no `topgun`, the namespaces are not offered and every colleague-visible write refuses.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const PORT_TIMEOUT_MS = 60_000;

/**
 * The `topgun` binary: the --topgun option, else the first `topgun` on PATH, else null.
 * @param {string | undefined} option
 * @returns {string | null}
 */
export function findTopgun(option) {
  if (option) return isExecutable(option) ? path.resolve(option) : null;
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    const p = path.join(dir, "topgun");
    if (isExecutable(p)) return p;
  }
  return null;
}

/** @param {string} p */
function isExecutable(p) {
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * @param {string} bin
 * @param {string[]} args
 * @param {string} stdin
 * @param {string} [cwd] the working folder; the runner's own when absent
 * @returns {Promise<{ exit: number, stdout: string, stderr: string, json: any, parsed: boolean }>}
 */
function invoke(bin, args, stdin, cwd) {
  return new Promise((resolve) => {
    const child = execFile(bin, args, { cwd, timeout: PORT_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, killSignal: "SIGKILL" }, (err, stdout, stderr) => {
      const exit = err ? (typeof err.code === "number" ? err.code : 1) : 0;
      let json = null;
      let parsed = false;
      try {
        json = JSON.parse(stdout);
        parsed = true;
      } catch {
        json = null;
      }
      resolve({ exit, stdout, stderr, json, parsed });
    });
    child.stdin?.end(stdin);
  });
}

/**
 * @typedef {{ description?: string, class: string, input?: object, output?: object }} PortVerb
 * @typedef {Record<string, Record<string, PortVerb>>} PortSchema  namespace -> verb -> PortVerb
 */

/** @param {string} bin @returns {Promise<PortSchema>} */
export async function portSchema(bin) {
  const r = await invoke(bin, ["schema", "--json"], "");
  if (r.exit !== 0 || !r.json || typeof r.json !== "object") throw new Error(`topgun schema failed (exit ${r.exit}): ${(r.stderr || r.stdout).slice(0, 500)}`);
  return r.json;
}

/**
 * The worktrees of the repo that holds `cwd`, with the mission of each. `worktree` is shown as
 * `<repo folder>/.claude/worktrees/<name>`, not as an absolute path. Exit 3 can still carry rows.
 * @param {string} bin
 * @param {string} cwd
 * @returns {Promise<Array<{ worktree: string, mission: string | null, present: boolean }>>}
 */
export async function worktreeList(bin, cwd) {
  const r = await invoke(bin, ["worktree", "list", "--json"], "", cwd);
  const body = r.json?.body;
  return (r.exit === 0 || r.exit === 3) && Array.isArray(body) ? body : [];
}

/**
 * @param {string} bin
 * @param {string} ns
 * @param {string} verb
 * @param {unknown} input
 * @param {{ project: string, cwd: string }} session the session's project and the mission's folder, never the program's
 * @returns {Promise<{ ok: true, value: unknown, bytes: number } | { ok: false, exit: number, upstreamCode?: string, message: string, fix?: string, bytes: number }>}
 */
export async function callPort(bin, ns, verb, input, { project, cwd }) {
  const r = await invoke(bin, [ns, verb, "--json", "--project", project], JSON.stringify(input ?? {}), cwd);
  const bytes = Buffer.byteLength(r.stdout);
  // `null` is a valid result (`host cr_find` with no match); only unparsable output fails.
  if (r.exit === 0 && r.parsed) return { ok: true, value: r.json, bytes };
  const err = r.json?.error;
  return { ok: false, exit: r.exit, upstreamCode: err?.code, message: err?.message ?? (r.stderr || r.stdout || `exit ${r.exit}`), fix: err?.fix, bytes };
}

/**
 * Run the crate's voice check on text a colleague will read.
 * @param {string | null} bin
 * @param {string} text
 * @param {string} cwd the mission's folder: the CLI takes the project's rules from its origin (it has no --project)
 * @returns {Promise<{ ok: true } | { ok: false, why: string, fix: string, upstreamCode?: string }>}
 */
export async function voiceCheck(bin, text, cwd) {
  if (!bin) {
    return {
      ok: false,
      why: "no voice check is available: `topgun` is not on PATH and no --topgun was given",
      fix: "Install topgun or pass --topgun <path>. Until then, colleague-visible writes refuse.",
    };
  }
  const r = await invoke(bin, ["voice", "check", "--json"], text, cwd);
  if (r.exit === 0 && r.json?.ok === true) return { ok: true };
  const j = r.json ?? {};
  const why = j.term ? `leaked term "${j.term}" (rule: ${j.rule ?? "unnamed"})` : `voice check failed: ${(j.message ?? r.stderr ?? `exit ${r.exit}`).slice(0, 500)}`;
  const fix = j.term ? `Rewrite the text without "${j.term}" (rule: ${j.rule ?? "unnamed"}).` : "Rewrite the text and run again.";
  return { ok: false, why, fix, upstreamCode: j.code };
}
