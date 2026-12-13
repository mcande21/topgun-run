// What a project offers (C4): on the project's list, classed, not owned by a port (C11), checked (§4), signed in.
// Builds the typed API and the search catalogue; a tool that is not offered is absent from both.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PORT_NAMESPACES, loadDeclaration, matches } from "./config.js";
import { RunFailure } from "./errors.js";
import { connectError, signInError } from "./connections.js";
import { hasKey } from "./keys.js";
import { portSchema } from "./ports.js";
import { denoCheck, sandboxEnv } from "./sandbox.js";
import { generate } from "./typegen.js";

/** Bounds on one server's tool list, for every transport (third review). */
export const TOOL_LIST_MAX = { tools: 500, chars: 2_000_000 };

/** Why a tool list is too large to use, or null. @param {unknown[]} listed */
export function toolListTooLarge(listed) {
  const chars = JSON.stringify(listed).length;
  if (listed.length <= TOOL_LIST_MAX.tools && chars <= TOOL_LIST_MAX.chars) return null;
  return `tool list too large: ${listed.length} tools, ${chars} chars (bounds ${TOOL_LIST_MAX.tools} tools, ${TOOL_LIST_MAX.chars} chars)`;
}

const PRELUDE = fileURLToPath(new URL("../sandbox/prelude.ts", import.meta.url));

/**
 * @typedef {import("./config.js").Declaration} Declaration
 * @typedef {import("./config.js").Project} Project
 * @typedef {{ class: string, readOnly: boolean, structured: boolean, price?: number }} OfferTool
 * @typedef {{ kind: "mcp" | "port", visibility: string, tools: Record<string, OfferTool> }} OfferServer
 * @typedef {{ name: string, kind: "mcp" | "port", status: string, code?: string, fix?: string, visibility?: string, version?: string,
 *   tools?: number, offered?: number, withOutputSchema?: number, rawDefChars?: number, notOffered?: Record<string, string> }} ServerStatus
 * @typedef {{ project: string, hash: string, retry: boolean, servers: ServerStatus[], offer: Record<string, OfferServer>, rejected: import("./typegen.js").Rejected[], apiChars: number, apiCheck: string }} Meta
 * @typedef {{ paths: ReturnType<typeof import("./home.js").homePaths>, project: Project, pool: import("./connections.js").Pool,
 *   topgun: string | null, deno: string }} Ctx
 */

/** @param {string} text */
export const sha = (text) => crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);

/** @param {string} serversDir @param {string} name */
export const checkFile = (serversDir, name) => path.join(serversDir, `${name}.check.json`);

/**
 * Is there a passing per-server check for this exact declaration?
 * @param {string} serversDir
 * @param {Declaration} d
 */
function checkPassed(serversDir, d) {
  try {
    const c = JSON.parse(fs.readFileSync(checkFile(serversDir, d.name), "utf8"));
    return c.ok === true && c.declarationHash === sha(d.text);
  } catch {
    return false;
  }
}

/**
 * The `topgun` binary as the cache sees it: resolved path, size and modification time, so a new build
 * at the same path rebuilds the catalogue. A same-size rebuild in the same instant needs `catalog`.
 * @param {string | null} bin
 */
function binaryId(bin) {
  if (!bin) return "no-topgun";
  try {
    const real = fs.realpathSync(bin);
    const s = fs.statSync(real);
    return `${real}:${s.size}:${s.mtimeMs}`;
  } catch {
    return `${bin}:unreadable`;
  }
}

/** @param {Ctx} ctx */
function inputsHash(ctx) {
  const parts = [ctx.project.text, binaryId(ctx.topgun), fs.readFileSync(PRELUDE, "utf8")];
  for (const name of Object.keys(ctx.project.servers)) {
    if (PORT_NAMESPACES.includes(name)) continue;
    try {
      const d = loadDeclaration(ctx.paths.servers, name);
      parts.push(d.text, String(checkPassed(ctx.paths.servers, d)), d.keys.map((k) => String(hasKey(k))).join(","));
    } catch (e) {
      parts.push(`invalid:${name}:${/** @type {Error} */ (e).message}`);
    }
  }
  return sha(parts.join("\u0000"));
}

/** @param {Ctx} ctx */
export function genDir(ctx) {
  return path.join(ctx.paths.gen, ctx.project.id);
}

/**
 * The project's catalogue, rebuilt only when an input changed or a server was unreachable last time.
 * @param {Ctx} ctx
 * @returns {Promise<Meta>}
 */
export async function ensureCatalog(ctx) {
  const dir = genDir(ctx);
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8"));
    if (!meta.retry && meta.hash === inputsHash(ctx) && ["api.ts", "types.ts"].every((f) => fs.existsSync(path.join(dir, f)))) return meta;
  } catch {}
  return buildCatalog(ctx);
}

/** Force the next run to rebuild (a server changed version under us). @param {Ctx} ctx */
export function invalidateCatalog(ctx) {
  fs.rmSync(path.join(genDir(ctx), "meta.json"), { force: true });
}

/**
 * @param {Ctx} ctx
 * @param {{ requireCheck?: boolean }} [opts] check-server builds without the check gate (it is the check)
 * @returns {Promise<Meta>}
 */
export async function buildCatalog(ctx, { requireCheck = true } = {}) {
  const hash = inputsHash(ctx);
  /** @type {ServerStatus[]} */
  const statuses = [];
  /** @type {Record<string, OfferServer>} */
  const offer = {};
  /** @type {Array<{ server: string, visibility: string, tools: import("./typegen.js").OfferedTool[] }>} */
  const gen = [];
  let retry = false;
  /** @type {import("./ports.js").PortSchema | null} */
  let schema = null;

  for (const [name, allow] of Object.entries(ctx.project.servers)) {
    if (PORT_NAMESPACES.includes(name)) {
      if (!ctx.topgun) {
        statuses.push({ name, kind: "port", status: "not offered: topgun absent", fix: "Install topgun or pass --topgun <path>." });
        continue;
      }
      try {
        schema ??= await portSchema(ctx.topgun);
      } catch (e) {
        statuses.push({ name, kind: "port", status: `not offered: ${/** @type {Error} */ (e).message}` });
        // a default port waits for a new binary (its identity is in the hash); a port the list names retries each run, as before
        if (!allow.byDefault) retry = true;
        continue;
      }
      const verbs = Object.entries(schema[name] ?? {}).filter(([v]) => matches(allow.tools, v));
      const tools = verbs.map(([verb, v]) => ({ server: name, tool: verb, description: v.description ?? "", inputSchema: v.input ?? { type: "object" }, outputSchema: v.output ?? null, annotations: null, class: v.class }));
      offer[name] = { kind: "port", visibility: "company", tools: Object.fromEntries(tools.map((t) => [t.tool, { class: t.class, readOnly: t.class === "read", structured: true }])) };
      gen.push({ server: name, visibility: "company", tools });
      statuses.push({ name, kind: "port", status: "ok", visibility: "company", tools: Object.keys(schema[name] ?? {}).length, offered: tools.length });
      continue;
    }

    /** @type {Declaration} */
    let d;
    try {
      d = loadDeclaration(ctx.paths.servers, name);
    } catch (e) {
      statuses.push({ name, kind: "mcp", status: "invalid declaration", code: "TG-RUN-011", fix: /** @type {Error} */ (e).message });
      continue;
    }
    const base = { name, kind: /** @type {"mcp"} */ ("mcp"), visibility: d.visibility };
    const pre = signInError(d);
    if (pre) {
      statuses.push({ ...base, status: "sign-in needed", code: pre.code, fix: pre.fix });
      continue;
    }
    if (requireCheck && !checkPassed(ctx.paths.servers, d)) {
      statuses.push({ ...base, status: "check needed", fix: `Run: topgun-run check-server ${name} --home ${ctx.paths.home}` });
      continue;
    }
    let listed;
    let version;
    try {
      const client = await ctx.pool.get(d);
      version = client.getServerVersion()?.version ?? "(none)";
      listed = (await client.listTools()).tools;
    } catch (e) {
      const err = e instanceof RunFailure ? e.error : connectError(d, e);
      statuses.push({ ...base, status: err.code === "TG-RUN-008" ? "sign-in needed" : "unreachable", code: err.code, fix: err.fix });
      retry = true;
      continue;
    }
    const tooLarge = toolListTooLarge(listed);
    if (tooLarge) {
      statuses.push({ ...base, version, status: tooLarge, fix: `Ask the server's maintainer for a smaller tool list; ${d.name} is not offered.` });
      continue;
    }
    if (requireCheck && version !== d.version) {
      statuses.push({ ...base, version, status: `version changed: pinned ${d.version}, server reports ${version}`, fix: `Update "version" in ${d.file} and run topgun-run check-server ${name}.` });
      continue;
    }
    /** @type {Record<string, string>} */
    const notOffered = {};
    const tools = [];
    for (const t of listed) {
      const why = refusal(d, allow, t.name);
      if (why) {
        notOffered[t.name] = why;
        continue;
      }
      const td = d.tools[t.name];
      tools.push({ server: name, tool: t.name, description: t.description ?? "", inputSchema: t.inputSchema, outputSchema: t.outputSchema ?? null, annotations: t.annotations ?? null, class: td.class, hint: td.hint, price: td.price });
    }
    offer[name] = {
      kind: "mcp",
      visibility: d.visibility,
      tools: Object.fromEntries(tools.map((t) => [t.tool, { class: t.class, readOnly: t.class === "read" && t.annotations?.readOnlyHint !== false, structured: Boolean(t.outputSchema), price: t.price }])),
    };
    gen.push({ server: name, visibility: d.visibility, tools });
    statuses.push({ ...base, version, status: "ok", tools: listed.length, offered: tools.length, withOutputSchema: listed.filter((t) => t.outputSchema).length, rawDefChars: JSON.stringify(listed).length, notOffered });
  }

  const { apiTs, typesTs, entries, rejected } = await generate(gen);
  // a tool whose schema was refused is not offered: say why, on the server's status and in the offer
  for (const r of rejected) {
    delete offer[r.server]?.tools[r.tool];
    const st = statuses.find((x) => x.name === r.server);
    if (st) {
      st.notOffered = { ...(st.notOffered ?? {}), [r.tool]: `schema refused: ${r.why}` };
      st.offered = Math.max(0, (st.offered ?? 1) - 1);
    }
  }
  const dir = genDir(ctx);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "types.ts"), typesTs);
  fs.writeFileSync(path.join(dir, "api.ts"), apiTs);
  fs.writeFileSync(path.join(dir, "catalog.json"), JSON.stringify(entries));
  fs.copyFileSync(PRELUDE, path.join(dir, "prelude.ts"));
  const check = await denoCheck(ctx.deno, path.join(dir, "api.ts"), sandboxEnv(ctx.paths.denoDir), dir);
  /** @type {Meta} */
  const meta = { project: ctx.project.id, hash, retry, servers: statuses, offer, rejected, apiChars: apiTs.length + typesTs.length, apiCheck: check.ok ? "ok" : check.output.slice(0, 2000) };
  fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2));
  return meta;
}

/**
 * Why a listed tool is not offered, or null when it is.
 * @param {Declaration} d
 * @param {import("./config.js").ServerAllow} allow
 * @param {string} tool
 */
export function refusal(d, allow, tool) {
  for (const [port, patterns] of Object.entries(d.portOwned)) {
    if (matches(patterns, tool)) return `owned by the ${port} port (C11): use the ${port} namespace`;
  }
  if (!matches(allow.tools, tool)) return "not on the project's list";
  if (!Object.hasOwn(d.tools, tool)) return "not classed in the declaration";
  return null;
}
