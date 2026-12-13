// Load and validate server declarations and a project's list of servers. Fail closed: a bad file is an error.
import fs from "node:fs";
import path from "node:path";
import { safeName } from "./home.js";

export const PORT_NAMESPACES = ["tracker", "host"];
const CLASSES = ["read", "write", "colleague-write", "person"];
export const LIMITS = { timeoutMs: 30_000, maxTimeoutMs: 120_000, maxOutputChars: 8_000, maxCalls: 50, maxResultBytes: 2_000_000 };

/**
 * @typedef {{ env?: string, keychain?: string, header?: string, bearer?: boolean, childEnv?: string }} KeySpec
 * @typedef {{ class: string, price?: number, hint?: string, probe?: Record<string, unknown> }} ToolDecl
 * @typedef {{ type: "http", url: string } | { type: "stdio", command: string, args: string[], env?: Record<string, string> }} Transport
 * @typedef {{ name: string, transport: Transport, version: string, visibility: "public" | "company", auth: "none" | "key" | "oauth",
 *   keys: KeySpec[], portOwned: Record<string, string[]>, tools: Record<string, ToolDecl>, file: string, text: string }} Declaration
 * @typedef {{ tools: "*" | string[], byDefault?: true }} ServerAllow
 *   byDefault: a port the list does not name, offered by the runner
 * @typedef {{ id: string, servers: Record<string, ServerAllow>, person: string[], limits: typeof LIMITS, file: string, text: string }} Project
 */

/** @param {string} file */
function readJson(file) {
  const text = fs.readFileSync(file, "utf8");
  try {
    return { text, json: JSON.parse(text) };
  } catch (e) {
    throw new Error(`${file}: not valid JSON: ${/** @type {Error} */ (e).message}`);
  }
}

/** @param {boolean} ok @param {string} file @param {string} msg */
function need(ok, file, msg) {
  if (!ok) throw new Error(`${file}: ${msg}`);
}

/** Tool-name patterns: exact, or a trailing `*`. @param {"*" | string[] | undefined} patterns @param {string} tool */
export function matches(patterns, tool) {
  if (patterns === "*") return true;
  return (patterns ?? []).some((p) => p === tool || (p.endsWith("*") && tool.startsWith(p.slice(0, -1))));
}

/**
 * @param {string} serversDir
 * @param {string} name
 * @returns {Declaration}
 */
export function loadDeclaration(serversDir, name) {
  safeName(name, "server");
  need(!PORT_NAMESPACES.includes(name), name, `'${name}' is reserved for the topgun port`);
  const file = path.join(serversDir, `${name}.json`);
  need(fs.existsSync(file), file, "no declaration for this server");
  const { text, json: d } = readJson(file);
  need(d.name === name, file, `"name" must be "${name}"`);
  const t = d.transport;
  need(t && (t.type === "http" || t.type === "stdio"), file, `"transport.type" must be "http" or "stdio"`);
  if (t.type === "http") need(typeof t.url === "string" && /^https?:\/\//.test(t.url), file, `"transport.url" must be an http(s) URL`);
  if (t.type === "stdio") need(typeof t.command === "string" && Array.isArray(t.args ?? []), file, `"transport.command" must be a string, "args" an array`);
  need(typeof d.version === "string" && d.version.length > 0, file, `"version" (the pinned version) is required`);
  need(d.visibility === "public" || d.visibility === "company", file, `"visibility" must be "public" or "company"`);
  need(["none", "key", "oauth"].includes(d.auth), file, `"auth" must be "none", "key" or "oauth"`);
  const keys = d.keys ?? [];
  need(Array.isArray(keys), file, `"keys" must be an array`);
  need(d.auth !== "key" || keys.length > 0, file, `"auth": "key" needs at least one entry in "keys"`);
  for (const k of keys) {
    need(Boolean(k.env) !== Boolean(k.keychain), file, "each key names exactly one of \"env\" or \"keychain\" (the name, never the value)");
    if (t.type === "http") need(typeof k.header === "string", file, "an http key needs \"header\"");
    if (t.type === "stdio") need(typeof k.childEnv === "string", file, "a stdio key needs \"childEnv\"");
  }
  // null-prototype maps: a tool named `toString` or `constructor` is not "declared" by inheritance (REVIEW F7)
  const tools = Object.assign(Object.create(null), d.tools ?? {});
  for (const [tool, td] of Object.entries(tools)) {
    need(CLASSES.includes(/** @type {any} */ (td).class), file, `tool "${tool}": "class" must be one of ${CLASSES.join(", ")}`);
  }
  const portOwned = Object.assign(Object.create(null), d.portOwned ?? {});
  for (const ns of Object.keys(portOwned)) need(PORT_NAMESPACES.includes(ns), file, `"portOwned" keys must be ${PORT_NAMESPACES.join(" or ")}`);
  return { name, transport: t, version: d.version, visibility: d.visibility, auth: d.auth, keys, portOwned, tools, file, text };
}

/** The list a new project starts with: Context7, declared by default. */
export const DEFAULT_PROJECT_LIST = { servers: { context7: { tools: "*" } }, person: [] };

/**
 * The project's list of servers and tools, person verbs and limits (C4). Every workbench of
 * the project sees every server on it. The tracker and host ports are on it unless the list names them.
 * A project with no list yet gets the default list, written to disk
 * so the person can edit it.
 * @param {string} file the project list (see home.js projectListFile)
 * @param {string} id the project name
 * @returns {Project}
 */
export function loadProject(file, id) {
  safeName(id, "project");
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(DEFAULT_PROJECT_LIST, null, 2)}\n`);
  }
  const { text, json: w } = readJson(file);
  need(w.servers && typeof w.servers === "object", file, `"servers" (the project's list) is required; use {} for none`);
  for (const [s, a] of Object.entries(w.servers)) {
    const tools = /** @type {any} */ (a)?.tools;
    need(tools === "*" || (Array.isArray(tools) && tools.every((x) => typeof x === "string")), file, `servers.${s}.tools must be "*" or a list of names`);
  }
  const lim = { ...LIMITS, ...(w.limits ?? {}) };
  for (const [k, v] of Object.entries(lim)) need(Number.isInteger(v) && v > 0, file, `limits.${k} must be a positive integer`);
  lim.maxTimeoutMs = Math.min(lim.maxTimeoutMs, LIMITS.maxTimeoutMs);
  lim.timeoutMs = Math.min(lim.timeoutMs, lim.maxTimeoutMs);
  const servers = Object.assign(Object.create(null), w.servers);
  // the ports are offered by default; a list that names one keeps control of it. The file is not rewritten.
  for (const ns of PORT_NAMESPACES) servers[ns] ??= { tools: "*", byDefault: true };
  return { id, servers, person: w.person ?? [], limits: lim, file, text };
}
