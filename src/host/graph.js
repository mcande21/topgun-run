// The module graph gate (REVIEW F1). Deno loads the entry module's static graph, literal dynamic imports
// included, WITHOUT checking --allow-read. So before `deno check` (which also reads and echoes those
// files) the host asks `deno info` for the graph and refuses any module that is not one of the run
// folder's own files, a `node:` builtin, or a `data:` module (whose own imports are in the graph too).
// Imports made at run time (computed paths, eval, Workers, scratch modules) are permission-checked by
// Deno and stay blocked outside scratch; T1 imports proves each route.
import { spawn } from "node:child_process";

const INFO_ARGS = ["info", "--json", "--no-config", "--no-remote", "--no-npm", "--no-lock"];
const INFO_TIMEOUT_MS = 15_000;
const INFO_MAX = 8 * 1024 * 1024;
export const RUN_FILES = ["prog.ts", "prelude.ts", "api.ts", "types.ts", "catalog.json", "servers.json"];

/** Comment directives that make the type-checker read a file; they only work as literal text. */
const DIRECTIVES = /\/\/\/\s*<reference\b|@ts-types\b|@deno-types\b|@ts-self-types\b|@jsxImportSource\b/;

/**
 * @param {{ deno: string, prog: string, runDir: string, env: Record<string, string>, code: string }} o
 * @returns {Promise<{ ok: true } | { ok: false, specifier: string }>}
 */
export async function checkGraph({ deno, prog, runDir, env, code }) {
  const directive = code.match(DIRECTIVES);
  if (directive) return { ok: false, specifier: `a ${directive[0].trim()} directive` };
  const out = await info(deno, prog, runDir, env);
  if (out === null) return { ok: false, specifier: "(the module graph could not be read in time)" };
  const allowed = new Set(RUN_FILES.map((f) => `file://${runDir}/${f}`));
  const ok = (/** @type {unknown} */ s) => typeof s !== "string" || allowed.has(s) || s.startsWith("node:") || s.startsWith("data:");
  /** @type {unknown[]} */
  const seen = [...(out.roots ?? [])];
  for (const m of out.modules ?? []) {
    seen.push(m.specifier, m.typesDependency?.dependency?.specifier);
    for (const d of m.dependencies ?? []) seen.push(d.code?.specifier, d.type?.specifier);
  }
  for (const [from, to] of Object.entries(out.redirects ?? {})) seen.push(from, to);
  const bad = seen.find((s) => !ok(s));
  return bad === undefined ? { ok: true } : { ok: false, specifier: String(bad) };
}

/**
 * `deno info --json`, bounded in time and size. Its text never reaches the agent.
 * @param {string} deno @param {string} prog @param {string} cwd @param {Record<string, string>} env
 * @returns {Promise<any | null>}
 */
function info(deno, prog, cwd, env) {
  return new Promise((resolve) => {
    const child = spawn(deno, [...INFO_ARGS, prog], { cwd, env, stdio: ["ignore", "pipe", "ignore"] });
    let buf = "";
    const done = (/** @type {any} */ v) => {
      clearTimeout(timer);
      if (child.exitCode === null) child.kill("SIGKILL");
      resolve(v);
    };
    const timer = setTimeout(() => done(null), INFO_TIMEOUT_MS);
    child.stdout.on("data", (d) => {
      buf += d;
      if (buf.length > INFO_MAX) done(null);
    });
    child.on("close", () => {
      try {
        done(JSON.parse(buf));
      } catch {
        done(null);
      }
    });
  });
}
