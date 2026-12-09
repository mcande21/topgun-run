// Command line: topgun-run mcp | run | search | catalog | check-server. Exit 0 only on outcome ok.
import fs from "node:fs";
import { buildCatalog } from "./catalog.js";
import { checkServer } from "./check-server.js";
import { openContext } from "./context.js";
import { resolveHome } from "./home.js";
import { serveMcp } from "./mcp-server.js";
import { execute } from "./runner.js";
import { startWatchdog } from "./watchdog.js";

/** The longest the host's main thread may stop; every synchronous wait in the host is shorter (keychain: 10 s). */
const STALL_MS = 30_000;

const USAGE = `usage:
  topgun-run mcp          --project <name> [--scope <id>] [--home <dir>] [--topgun <path>]
  topgun-run run         --project <name> [--scope <id>] [--timeout <ms>] [--json] [--home <dir>] [--topgun <path>]  < program.ts
  topgun-run search      --project <name> [--json] [--home <dir>] < program.ts
  topgun-run catalog     --project <name> [--json] [--home <dir>] [--topgun <path>]
  topgun-run check-server <name> [--json] [--home <dir>]
home: --home, else $TOPGUN_HOME/run, else ~/.topgun-run
project list: $TOPGUN_HOME/projects/<name>/run/servers.json with Top Gun, else <home>/projects/<name>/run/servers.json`;

const VALUE_FLAGS = ["--home", "--project", "--scope", "--timeout", "--topgun"];

/** @param {string[]} argv */
function parse(argv) {
  /** @type {Record<string, string>} */
  const flags = {};
  const positional = [];
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") json = true;
    else if (VALUE_FLAGS.includes(a)) {
      if (argv[i + 1] === undefined) throw new Error(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    } else if (a.startsWith("--")) throw new Error(`unknown option ${a}`);
    else positional.push(a);
  }
  return { cmd: positional[0], positional: positional.slice(1), flags, json };
}

/** @param {Record<string, string>} flags */
function needProject(flags) {
  if (!flags.project) throw new Error("--project is required");
  return flags.project;
}

/** @param {import("./catalog.js").Meta} meta */
function catalogText(meta) {
  const lines = [`project ${meta.project} · ${meta.apiChars} chars of types · deno check ${meta.apiCheck === "ok" ? "ok" : "FAILED"}`];
  for (const s of meta.servers) {
    const detail = s.status === "ok" ? `${s.offered}/${s.tools} tools offered${s.withOutputSchema !== undefined ? `, ${s.withOutputSchema} with output schema, ${s.rawDefChars} chars of definitions` : ""}` : s.fix ?? "";
    lines.push(`${s.name}  ${s.status}${s.visibility ? `  ${s.visibility}` : ""}  ${detail}`);
  }
  if (meta.apiCheck !== "ok") lines.push(meta.apiCheck);
  return lines.join("\n");
}

/** @param {Awaited<ReturnType<typeof checkServer>>} r */
function checkText(r) {
  return [`check-server ${r.server} · ${r.ok ? "PASS" : "FAIL"} · version ${r.version}`, ...r.items.map((i) => `${i.ok ? "pass" : "FAIL"} ${i.n}. ${i.name}: ${i.detail}`)].join("\n");
}

/** @param {string[]} argv @returns {Promise<number>} exit code */
export async function main(argv) {
  // if the main thread is ever blocked this long, the process dies rather than hang (watchdog.js)
  startWatchdog(STALL_MS);
  let p;
  try {
    p = parse(argv);
  } catch (e) {
    process.stderr.write(`${/** @type {Error} */ (e).message}\n${USAGE}\n`);
    return 2;
  }
  const { cmd, positional, flags, json } = p;
  const home = resolveHome(flags.home);
  try {
    if (cmd === "mcp") {
      const ctx = openContext({ home, project: needProject(flags), topgun: flags.topgun });
      await serveMcp(ctx, flags.scope ?? `session-${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}-${process.pid}`);
      return 0;
    }
    if (cmd === "run" || cmd === "search") {
      const ctx = openContext({ home, project: needProject(flags), topgun: flags.topgun });
      try {
        const code = fs.readFileSync(0, "utf8");
        const timeoutMs = flags.timeout ? Number(flags.timeout) : undefined;
        if (timeoutMs !== undefined && !Number.isInteger(timeoutMs)) throw new Error("--timeout must be an integer (ms)");
        const r = await execute(ctx, { mode: cmd, code, scope: flags.scope ?? "default", timeoutMs });
        const { text, runId, ...rest } = r;
        process.stdout.write(json ? `${JSON.stringify({ runId, ...rest })}\n` : text);
        return r.outcome === "ok" ? 0 : 1;
      } finally {
        await ctx.pool.closeAll();
      }
    }
    if (cmd === "catalog") {
      const ctx = openContext({ home, project: needProject(flags), topgun: flags.topgun });
      try {
        const meta = await buildCatalog(ctx);
        process.stdout.write(json ? `${JSON.stringify({ outcome: meta.apiCheck === "ok" ? "ok" : "error", ...meta })}\n` : `${catalogText(meta)}\n`);
        return meta.apiCheck === "ok" ? 0 : 1;
      } finally {
        await ctx.pool.closeAll();
      }
    }
    if (cmd === "check-server") {
      if (!positional[0]) throw new Error("check-server needs a server name");
      const r = await checkServer({ home, name: positional[0] });
      process.stdout.write(json ? `${JSON.stringify({ outcome: r.ok ? "ok" : "error", ...r })}\n` : `${checkText(r)}\n`);
      return r.ok ? 0 : 1;
    }
    process.stderr.write(`${cmd ? `unknown command ${cmd}\n` : ""}${USAGE}\n`);
    return 2;
  } catch (e) {
    process.stderr.write(`topgun-run: ${/** @type {Error} */ (e).message}\n`);
    return 2;
  }
}
