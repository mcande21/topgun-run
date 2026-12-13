// One `run` or `search`: type-check, run in a fresh sandbox, broker each call through policy, report.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { McpError } from "@modelcontextprotocol/sdk/types.js";
import { genDir, ensureCatalog, invalidateCatalog } from "./catalog.js";
import { loadDeclaration } from "./config.js";
import { CODES, RunFailure, cut, runError } from "./errors.js";
import { scrub, scrubDeep } from "./keys.js";
import { label, stripControl } from "./untrusted.js";
import { decide } from "./policy.js";
import { callPort } from "./ports.js";
import { workFolder } from "./mission.js";
import { appendRunLog, renderBody, reportLine } from "./report.js";
import { denoCheck, runSandbox, sandboxEnv } from "./sandbox.js";
import { SCRATCH_MAX_BYTES, SCRATCH_MAX_ENTRIES, inspectScratch, scratchDir } from "./scratch.js";
import { checkGraph } from "./graph.js";
import { camel } from "./typegen.js";
import { realDir } from "./home.js";

/**
 * @typedef {import("./catalog.js").Ctx} Ctx
 * @typedef {import("./errors.js").RunError} RunError
 * @typedef {import("./errors.js").Position} Position
 * @typedef {{ runId: string, outcome: string, report: string, warnings: RunError[], truncated: boolean, text: string,
 *   logs?: string[], result?: unknown, output?: string, error?: RunError }} RunResult
 *   text: what the model sees. When truncated, `output` holds the cut sections instead of `logs` and `result`.
 */

const SEARCH_TYPES = `type CatalogEntry = { server: string; tool: string; fn: string; class: string; visibility: string; description: string;
  signature: string; hint: string | null; annotations: any; inputSchema: any; outputSchema: any };
type ServerStatus = { name: string; kind: string; status: string; visibility?: string; offered?: number; fix?: string };`;

/**
 * @param {"run" | "search"} mode
 * @param {string[]} namespaces
 * @param {string} scratch
 */
function header(mode, namespaces, scratch) {
  if (mode === "search") {
    return [
      'import { __finish } from "./prelude.ts";',
      'import __catalog from "./catalog.json" with { type: "json" };',
      'import __servers from "./servers.json" with { type: "json" };',
      SEARCH_TYPES,
      "const catalog: CatalogEntry[] = __catalog as CatalogEntry[];",
      "const servers: ServerStatus[] = __servers as ServerStatus[];",
      "__finish((async () => {",
      "",
    ].join("\n");
  }
  return [
    'import { __finish, ToolError } from "./prelude.ts";',
    namespaces.length ? `import { ${namespaces.join(", ")} } from "./api.ts";` : "",
    `const scratch: string = ${JSON.stringify(scratch)};`,
    "__finish((async () => {",
    "",
  ].join("\n");
}

/** @param {string} text @param {number} headerLines */
function toProgram(text, headerLines) {
  return text.replace(/(?:file:\/\/)?\S*?prog\.ts:(\d+):(\d+)/g, (_, l, c) => `program:${Number(l) - headerLines}:${c}`);
}

/** @param {string | null | undefined} text @param {number} headerLines @returns {Position | null} */
function firstPosition(text, headerLines) {
  const m = (text ?? "").match(/prog\.ts:(\d+):(\d+)/);
  if (!m) return null;
  const line = Number(m[1]) - headerLines;
  return line > 0 ? { line, column: Number(m[2]) } : null;
}

/**
 * The TG-RUN-001 error from `deno check` output. A missing namespace names the server's status.
 * @param {string} output
 * @param {string} runDir
 * @param {number} headerLines
 * @param {import("./catalog.js").ServerStatus[]} servers
 */
function typeError(output, runDir, headerLines, servers) {
  const clean = toProgram(output.split(`file://${runDir}/`).join("").split(`${runDir}/`).join(""), headerLines)
    .replace(/^(\d+)( \|)/gm, (_, n, bar) => `${Number(n) - headerLines}${bar}`)
    .replace(/\n*error: Type checking failed\.\s*$/, "")
    .trim();
  const first = (clean.split("\n").find((l) => /^TS\d+|error:/.test(l)) ?? clean.split("\n")[0] ?? "").replace(/^TS\d+ \[ERROR\]: /, "");
  const declared = clean.match(/declared here on type '([^']+)'[\s\S]*?at ((?:api|types)\.ts:\d+:\d+)/);
  const missing = clean.match(/Cannot find name '([^']+)'/)?.[1];
  const absent = missing ? servers.find((s) => camel(s.name) === missing && s.status !== "ok") : undefined;
  const fix = absent
    ? `${absent.name} is not offered for this project: ${absent.status}${absent.code ? ` (${absent.code})` : ""}. ${absent.fix ?? ""}`.trim()
    : declared
      ? `Fix the value: ${first} The type ${declared[1]} is declared at ${declared[2]}; read it with search.`
      : `Fix the program: ${first}`;
  return runError("TG-RUN-001", { at: firstPosition(output, headerLines), why: `${clean}\nNo call was made.`, fix });
}

/** Most RPC frames a run may send (calls past the cap still get an answer, up to this many). */
const FRAMES_PER_CALL = 2;
const NAME_MAX = 128;
const ARGS_MAX = 1_000_000;

/**
 * Hide this machine's paths from text the agent sees.
 * @param {string} home
 */
function pathHider(home) {
  const pairs = [[home, "<home>"], [fs.realpathSync(os.tmpdir()), "<tmp>"], [os.tmpdir(), "<tmp>"], [os.homedir(), "~"]];
  return (/** @type {string} */ text) => pairs.reduce((t, [from, to]) => (from.length > 1 ? t.split(from).join(to) : t), text);
}

/**
 * @param {Ctx} ctx
 * @param {{ mode: "run" | "search", code: string, scope: string, timeoutMs?: number, env?: Record<string, string> }} o
 *   env replaces the cleared sandbox environment; only the isolation tests set it.
 * @returns {Promise<RunResult>}
 */
export async function execute(ctx, o) {
  const t0 = Date.now();
  const runId = `r-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
  const lim = ctx.project.limits;
  /** @type {RunState} */
  const st = { c: { calls: 0, errors: 0, denied: 0, bytesIn: 0, bytesOut: 0, ms: 0, cost: null, servers: Object.create(null) }, callLog: [], writes: [], logs: [], result: undefined, error: null };
  try {
    await withRunStorage(ctx.paths.denoDir, () => runProgram(ctx, o, runId, st));
  } catch (e) {
    st.error = runError("TG-RUN-014", { why: `the runner failed: ${String(/** @type {Error} */ (e)?.message ?? e)}`, fix: "Run again; if it fails again, report it with the run id." });
  }

  const hide = pathHider(ctx.paths.home);
  const clean = (/** @type {string} */ t) => stripControl(hide(scrub(t)));
  /** @type {(v: unknown) => unknown} */
  const cleanDeep = (v) => (typeof v === "string" ? clean(v) : Array.isArray(v) ? v.map(cleanDeep) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [clean(k), cleanDeep(x)])) : v);
  const logs = st.logs.map(clean);
  const result = cleanDeep(st.result);
  const error = st.error ? { ...st.error, why: clean(st.error.why), fix: clean(st.error.fix) } : null;
  const writes = st.writes.map((w) => ({ ...w, target: clean(w.target) }));
  const { body, warning, truncated, output } = renderBody({ writes, logs, result, error, cap: lim.maxOutputChars });
  const c = st.c;
  c.bytesOut = body.length;
  c.ms = Date.now() - t0;
  const outcome = error ? CODES[error.code].outcome : "ok";
  const report = reportLine(outcome, c);
  appendRunLog(ctx.paths.runs, {
    runId,
    at: new Date().toISOString(),
    mode: o.mode,
    project: ctx.project.id,
    scope: o.scope,
    outcome,
    code: error?.code ?? null,
    calls: c.calls,
    errors: c.errors,
    denied: c.denied,
    bytesIn: c.bytesIn,
    bytesOut: c.bytesOut,
    ms: c.ms,
    cost: c.cost,
    servers: c.servers,
    callLog: st.callLog.map((x) => ({ runId, ...x })),
  });
  /** @type {RunResult} */
  const r = { runId, outcome, report, warnings: warning ? [warning] : [], truncated, text: `${report}\n${body}` };
  if (truncated) r.output = output;
  else {
    r.logs = logs;
    r.result = result;
  }
  if (error) r.error = error;
  return r;
}

/**
 * @typedef {{ c: import("./report.js").Counts, callLog: Array<{ n: number, server: string, tool: string, ms: number, bytes: number, outcome: string }>,
 *   writes: import("./report.js").Write[], logs: string[], result: unknown, error: RunError | null }} RunState
 */

const WRITE_CLASSES = ["write", "colleague-write"];

/** What a write acts on: the input's key, id, source or branch, else `-`. Program text, so one short field. @param {unknown} input */
function writeTarget(input) {
  if (!input || typeof input !== "object") return "-";
  for (const k of ["key", "id", "source", "branch"]) {
    const v = /** @type {Record<string, unknown>} */ (input)[k];
    // one field: a space would let program text pass as the outcome
    if (typeof v === "string" || typeof v === "number") return label(String(v)).replace(/ /g, "_") || "-";
  }
  return "-";
}

/**
 * Write the program, refuse what must not run, run it, and turn what came back into host facts.
 * @param {Ctx} ctx
 * @param {{ mode: "run" | "search", code: string, scope: string, timeoutMs?: number, env?: Record<string, string> }} o
 * @param {string} runId
 * @param {RunState} st
 */
async function runProgram(ctx, { mode, code, scope, timeoutMs, env }, runId, st) {
  const lim = ctx.project.limits;
  const deadline = Math.min(Math.max(1, timeoutMs ?? lim.timeoutMs), lim.maxTimeoutMs);
  const c = st.c;
  const meta = await ensureCatalog(ctx);
  const scratch = scratchDir(ctx.paths.scratch, scope);
  const namespaces = Object.keys(meta.offer).map(camel);
  const head = header(mode, namespaces, scratch);
  const headerLines = head.split("\n").length - 1;
  const runDir = realDir(path.join(ctx.paths.tmp, runId));
  const env0 = env ?? sandboxEnv(ctx.paths.denoDir);
  const gen = genDir(ctx);
  /** Errors the host sent to the program, by call id: the only ToolErrors it will accept back. */
  const sent = new Map();
  /** @type {Promise<string> | null} */
  let found = null;
  /** The mission's folder, where port calls and voice checks run: looked up once per run, on first use. */
  const folder = () => (found ??= workFolder({ topgun: ctx.topgun, project: ctx.project.id, scope, start: process.cwd() }));

  try {
    for (const f of ["api.ts", "types.ts", "prelude.ts", "catalog.json"]) fs.copyFileSync(path.join(gen, f), path.join(runDir, f));
    fs.writeFileSync(path.join(runDir, "servers.json"), JSON.stringify(meta.servers));
    const prog = path.join(runDir, "prog.ts");
    fs.writeFileSync(prog, `${head}${code}\n})());\n`);

    const sc = inspectScratch(scratch);
    if (sc.links.length) {
      st.error = runError("TG-RUN-012", {
        why: `the scratch dir ${scratch} holds a link that could reach outside it: ${sc.links.slice(0, 5).join(", ")}`,
        fix: `Remove the link from ${scratch} (the host does not run while it is there).`,
      });
      return;
    }
    if (sc.overEntries || sc.bytes > SCRATCH_MAX_BYTES) {
      st.error = runError("TG-RUN-009", {
        why: sc.overEntries
          ? `the scratch dir ${scratch} holds more than ${SCRATCH_MAX_ENTRIES} entries`
          : `the scratch dir ${scratch} uses ${sc.bytes} bytes; the quota is ${SCRATCH_MAX_BYTES}`,
        fix: `Remove files from ${scratch}; the host does not run while it is over the quota.`,
      });
      return;
    }
    const graph = await checkGraph({ deno: ctx.deno, prog, runDir, env: env0, code });
    const chk = graph.ok ? await denoCheck(ctx.deno, prog, env0, runDir) : null;
    if (!graph.ok) {
      st.error = runError("TG-RUN-001", {
        why: `the program imports a module outside the run folder: ${graph.specifier.slice(0, 200)}. No file was read and no call was made.`,
        fix: "Use only the namespaces in scope; read and write files only under `scratch`, with Deno.readTextFile and Deno.writeTextFile.",
      });
      return;
    }
    if (chk && !chk.ok) {
      st.error = typeError(chk.output, runDir, headerLines, meta.servers);
      return;
    }

    /** @type {Record<string, import("./config.js").Declaration>} */
    const decls = Object.create(null);
    let frames = 0;
    const out = await runSandbox({
      deno: ctx.deno,
      prog,
      runDir,
      scratch,
      env: env0,
      timeoutMs: deadline,
      onCall: async (msg, stop) => {
        if (++frames > FRAMES_PER_CALL * lim.maxCalls) {
          stop();
          return null;
        }
        const id = msg.id;
        if (!Number.isSafeInteger(id) || id < 0) return null;
        const n = ++c.calls;
        const at = firstPosition(typeof msg.site === "string" ? `prog.ts:${msg.site}` : null, headerLines);
        const valid = (/** @type {unknown} */ v) => typeof v === "string" && v.length > 0 && v.length <= NAME_MAX;
        const server = valid(msg.server) ? String(msg.server) : null;
        const tool = valid(msg.tool) ? String(msg.tool) : null;
        const key = server && Object.hasOwn(meta.offer, server) ? server : "(not offered)";
        const s = (c.servers[key] ??= { calls: 0, bytes: 0, ms: 0 });
        s.calls++;
        const c0 = Date.now();
        /** @type {Awaited<ReturnType<typeof broker>>} */
        let answer;
        const argsText = JSON.stringify(msg.args ?? {}) ?? "";
        /** The class of the call once the broker sends it; null while it has not left the host. */
        let sentClass = null;
        if (!server || !tool) {
          answer = { denied: true, bytes: 0, error: runError("TG-RUN-002", { tool: `${label(msg.server)}.${label(msg.tool)}`, at, why: "the call names no valid server and tool", fix: "Call a tool through its namespace; read the names with search." }) };
        } else if (argsText.length > ARGS_MAX) {
          answer = { denied: true, bytes: 0, error: runError("TG-RUN-009", { tool: `${server}.${tool}`, at, why: `the call's input is ${argsText.length} chars; the cap is ${ARGS_MAX}`, fix: "Send less in one call." }) };
        } else {
          try {
            answer = await broker({ ctx, meta, mode, decls, server, tool, input: msg.args, n, at, folder, sending: (cls) => (sentClass = cls) });
          } catch (e) {
            answer = { bytes: 0, error: runError("TG-RUN-011", { tool: `${server}.${tool}`, at, why: scrub(String(/** @type {Error} */ (e).message ?? e)), fix: `Run topgun-run check-server ${server}.` }) };
          }
        }
        const ms = Date.now() - c0;
        s.ms += ms;
        s.bytes += answer.bytes;
        c.bytesIn += answer.bytes;
        if (answer.error) {
          if (answer.denied) c.denied++;
          else c.errors++;
          sent.set(id, answer.error);
        } else if (answer.price !== undefined) {
          c.cost = (c.cost ?? 0) + answer.price;
        }
        st.callLog.push({ n, server: label(msg.server), tool: label(msg.tool), ms, bytes: answer.bytes, outcome: answer.error ? answer.error.code : "ok" });
        if (sentClass && WRITE_CLASSES.includes(sentClass)) {
          st.writes.push({ cls: sentClass, name: `${server}.${tool}`, target: writeTarget(msg.args), outcome: answer.error ? answer.error.code : "ok" });
        }
        return answer.error ? { id, error: answer.error } : { id, value: answer.value };
      },
    });

    const done = out.done;
    st.logs = Array.isArray(done?.logs) ? done.logs.map((l) => toProgram(String(l), headerLines)) : [];
    st.result = done?.result;
    if (out.timedOut) {
      st.error = runError("TG-RUN-005", {
        why: `killed after ${deadline} ms (SIGKILL); ${c.calls} calls had been made; logs from this run are lost`,
        fix: "Split the work into smaller runs, or return progress as the result.",
      });
    } else if (out.overflow) {
      st.error = runError("TG-RUN-009", { why: "the program wrote more than 32 MB to stdout", fix: "Return less: filter in the program." });
    } else if (out.stopped) {
      st.error = runError("TG-RUN-009", { why: `the program sent more than ${FRAMES_PER_CALL * lim.maxCalls} call frames; the run was stopped`, fix: `Do at most ${lim.maxCalls} calls per run.` });
    } else if (done?.toolError) {
      // only an error this host sent, matched by call id, comes back as a host error; anything else is the program's
      const mine = sent.get(done.toolError.callId);
      st.error = mine ?? runError("TG-RUN-010", {
        why: `the program ended with an error that no call returned (it claims ${label(done.toolError.code)}); the host did not send it`,
        fix: "Throw a plain Error, or rethrow the ToolError a call gave you.",
      });
    } else if (done?.thrown) {
      const t = done.thrown;
      const at = firstPosition(String(t.stack ?? ""), headerLines);
      st.error = runError("TG-RUN-010", {
        at,
        why: `${label(t.name)}: ${toProgram(cut(String(t.message ?? "")), headerLines)}`,
        fix: at ? `Fix the error at program:${at.line}:${at.column}, or catch it.` : "Fix the error, or catch it.",
      });
    } else if (!done) {
      const text = toProgram(out.stderr.split(`file://${runDir}/`).join(""), headerLines).trim();
      st.error = runError("TG-RUN-010", {
        at: firstPosition(out.stderr, headerLines),
        why: text || `the program exited (code ${out.exit}) without a result`,
        fix: "Return a value from the program; do not exit the process.",
      });
    }
  } finally {
    fs.rmSync(runDir, { recursive: true, force: true });
  }
}

let active = 0;
/**
 * Deno keeps localStorage and the Cache API per main module under DENO_DIR/location_data; every run has
 * a new main module, so that store only grows. Remove it when no run in this host is using it.
 * @param {string} denoDir
 * @param {() => Promise<void>} body
 */
async function withRunStorage(denoDir, body) {
  active++;
  try {
    await body();
  } finally {
    if (--active === 0) fs.rmSync(path.join(denoDir, "location_data"), { recursive: true, force: true });
  }
}

/**
 * One call from the sandbox: policy first, then the server or the port. Results are scrubbed of keys.
 * @param {{ ctx: Ctx, meta: import("./catalog.js").Meta, mode: string, decls: Record<string, import("./config.js").Declaration>,
 *   server: string, tool: string, input: unknown, n: number, at: Position | null, folder: () => Promise<string>, sending: (cls: string) => void }} o
 *   sending: told the call's class the moment the call leaves the host
 * @returns {Promise<{ value?: unknown, error?: RunError, denied?: boolean, bytes: number, price?: number }>}
 */
async function broker({ ctx, meta, mode, decls, server, tool, input, n, at, folder, sending }) {
  const name = `${server}.${tool}`;
  if (mode === "search") {
    return { denied: true, bytes: 0, error: runError("TG-RUN-002", { tool: name, at, why: "search makes no tool calls", fix: "Use run to call tools." }) };
  }
  const refused = await decide({ meta, project: ctx.project, topgun: ctx.topgun, server, tool, input, callNumber: n, at, folder });
  if (refused) return { denied: true, bytes: 0, error: refused };
  const offered = meta.offer[server];
  const t = offered.tools[tool];

  if (offered.kind === "port") {
    const cwd = await folder();
    sending(t.class);
    const r = await callPort(/** @type {string} */ (ctx.topgun), server, tool, input, { project: ctx.project.id, cwd });
    if (r.bytes > ctx.project.limits.maxResultBytes) {
      return { bytes: r.bytes, error: runError("TG-RUN-009", { tool: name, at, why: `the result was ${r.bytes} bytes; the per-call cap is ${ctx.project.limits.maxResultBytes}`, fix: "Ask for less (a narrower query or a smaller page)." }) };
    }
    if (r.ok) return { value: scrubDeep(r.value), bytes: r.bytes };
    // DESIGN §11: exit 4 is the person's act (TG-TRK-007, TG-HOST-002); a TG-VOICE code is a voice refusal.
    if (r.exit === 4) {
      return { bytes: r.bytes, error: runError("TG-RUN-004", { tool: name, at, why: scrub(r.message), fix: scrub(r.fix ? `Ask the person to run: ${r.fix}` : "Ask the person to do it."), upstreamCode: r.upstreamCode }) };
    }
    if (r.upstreamCode?.startsWith("TG-VOICE-")) {
      return { bytes: r.bytes, error: runError("TG-RUN-003", { tool: name, at, why: scrub(r.message), fix: scrub(r.fix ?? "Rewrite the text and run again."), upstreamCode: r.upstreamCode }) };
    }
    return {
      bytes: r.bytes,
      error: runError("TG-RUN-007", { tool: name, at, why: scrub(r.message), fix: "Fix the input from the message; read the signature with search.", upstreamCode: r.upstreamCode }),
    };
  }

  const d = (decls[server] ??= loadDeclaration(ctx.paths.servers, server));
  let client;
  try {
    client = await ctx.pool.get(d);
  } catch (e) {
    const err = e instanceof RunFailure ? e.error : runError("TG-RUN-011", { why: String(e), fix: "Run topgun-run check-server." });
    return { bytes: 0, error: { ...err, where: { ...err.where, tool: name, program: at ? `program:${at.line}:${at.column}` : null, line: at?.line ?? null, column: at?.column ?? null }, retryable: err.retryable && t.readOnly } };
  }
  const version = client.getServerVersion()?.version ?? "(none)";
  if (version !== d.version) {
    invalidateCatalog(ctx);
    return {
      bytes: 0,
      error: runError("TG-RUN-011", { tool: name, at, why: `${server} now reports version ${version}; the checked pin is ${d.version}`, fix: `Update "version" in ${d.file} and run topgun-run check-server ${server}.` }),
    };
  }
  try {
    sending(t.class);
    const res = await client.callTool({ name: tool, arguments: /** @type {any} */ (input ?? {}) });
    const bytes = JSON.stringify(res).length;
    if (bytes > ctx.project.limits.maxResultBytes) {
      return { bytes, error: runError("TG-RUN-009", { tool: name, at, why: `the result was ${bytes} bytes; the per-call cap is ${ctx.project.limits.maxResultBytes}`, fix: "Ask the server for less (a narrower query or a smaller page)." }) };
    }
    const content = /** @type {Array<{ type: string, text?: string }>} */ (res.content ?? []);
    const text = content.filter((x) => x.type === "text").map((x) => x.text).join("\n");
    if (res.isError) {
      return { bytes, error: runError("TG-RUN-007", { tool: name, at, why: scrub(text), fix: "Fix the input from the server's message; read the signature with search." }) };
    }
    const value = t.structured && res.structuredContent ? res.structuredContent : text;
    return { value: scrubDeep(value), bytes, price: t.price };
  } catch (e) {
    const transport = !(e instanceof McpError);
    const msg = scrub(String(/** @type {Error} */ (e).message ?? e));
    if (transport) return { bytes: 0, error: runError("TG-RUN-011", { tool: name, at, why: `${server} (pinned ${d.version}): ${msg}`, fix: `Run topgun-run check-server ${server}.`, retryable: t.readOnly }) };
    const timeoutish = e.code === -32001;
    return { bytes: 0, error: runError("TG-RUN-007", { tool: name, at, why: msg, fix: "Fix the input from the server's message; read the signature with search.", retryable: t.readOnly && timeoutish }) };
  }
}
