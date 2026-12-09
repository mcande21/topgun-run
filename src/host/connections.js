// Upstream MCP connections, on the trusted side only. Keys are added here and nowhere else.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { RunFailure, runError } from "./errors.js";
import { keyHome, readKey } from "./keys.js";

/** @typedef {import("./config.js").Declaration} Declaration */

/** The most one response from an HTTP server may hold (the SDK's stdio transport has its own, 10 MB). */
const HTTP_RESPONSE_MAX = 10 * 1024 * 1024;
const STRUCTURED_MAX = 2_000_000;

/**
 * The SDK compiles each tool's outputSchema with a backtracking validator and runs it in the host on every
 * result (third review: a `pattern` froze the host; an external `$ref` crashed check-server). This validator
 * compiles nothing: it checks only, in linear time, that structured output is a plain object of bounded size.
 * The output type is documentation for the program, not a security check.
 * @type {import("@modelcontextprotocol/sdk/validation/types.js").jsonSchemaValidator}
 */
const shallowValidator = {
  getValidator: () => (input) => {
    const ok = typeof input === "object" && input !== null && !Array.isArray(input) && (JSON.stringify(input)?.length ?? Infinity) <= STRUCTURED_MAX;
    return ok ? { valid: true, data: /** @type {any} */ (input), errorMessage: undefined } : { valid: false, data: undefined, errorMessage: "structured output is not an object of bounded size" };
  },
};

/**
 * fetch with a byte bound on every response body, so no HTTP server can make the host read without limit.
 * @param {number} limit
 * @returns {typeof fetch}
 */
function boundedFetch(limit) {
  return async (url, init) => {
    const res = await fetch(url, init);
    if (!res.body) return res;
    let n = 0;
    const body = res.body.pipeThrough(
      new TransformStream({
        transform(chunk, ctl) {
          n += chunk.byteLength;
          if (n > limit) ctl.error(new Error(`the server's response is over ${limit} bytes`));
          else ctl.enqueue(chunk);
        },
      }),
    );
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  };
}

/** @param {unknown} e */
function isAuthFailure(e) {
  const err = /** @type {any} */ (e);
  return err?.code === 401 || err?.code === 403 || err?.name === "UnauthorizedError" || /\b(401|403)\b|unauthori[sz]ed|forbidden/i.test(String(err?.message));
}

/** @param {Declaration} d */
function transportLabel(d) {
  return d.transport.type === "http" ? d.transport.url : [d.transport.command, ...d.transport.args].join(" ");
}

/**
 * The TG-RUN-008 / TG-RUN-011 error for a connection that failed.
 * @param {Declaration} d
 * @param {unknown} e
 * @param {{ tool?: string | null, at?: import("./errors.js").Position | null }} [where]
 */
export function connectError(d, e, where = {}) {
  const msg = String(/** @type {any} */ (e)?.message ?? e);
  if (isAuthFailure(e)) {
    return runError("TG-RUN-008", {
      ...where,
      why: `${d.name} refused the key: ${msg}`,
      fix: d.keys.length ? `Check the key. ${d.keys.map(keyHome).join("; ")}.` : `${d.name} needs sign-in, which this version does not support.`,
    });
  }
  return runError("TG-RUN-011", {
    ...where,
    why: `${d.name} (${transportLabel(d)}, pinned ${d.version}) did not answer: ${msg}`,
    fix: `Check that ${d.name} runs at version ${d.version} with this machine's runtimes; run topgun-run check-server ${d.name}.`,
    retryable: true,
  });
}

/** TG-RUN-008 before connecting, when sign-in is impossible. @param {Declaration} d */
export function signInError(d) {
  if (d.auth === "oauth") {
    return runError("TG-RUN-008", { why: `${d.name} needs OAuth sign-in; this version supports key sign-in only`, fix: "Use a key-authenticated server, or wait for OAuth support." });
  }
  const missing = d.keys.filter((k) => readKey(k) === null);
  if (missing.length === 0) return null;
  return runError("TG-RUN-008", {
    why: `${d.name}: key missing (${missing.map((k) => k.env ?? `keychain ${k.keychain}`).join(", ")})`,
    fix: `${missing.map(keyHome).join("; ")}.`,
  });
}

/** @param {Declaration} d */
function makeTransport(d) {
  if (d.transport.type === "http") {
    /** @type {Record<string, string>} */
    const headers = {};
    for (const k of d.keys) {
      const v = /** @type {string} */ (readKey(k));
      headers[/** @type {string} */ (k.header)] = k.bearer ? `Bearer ${v}` : v;
    }
    return new StreamableHTTPClientTransport(new URL(d.transport.url), { requestInit: { headers }, fetch: boundedFetch(HTTP_RESPONSE_MAX) });
  }
  /** @type {Record<string, string>} */
  const env = { ...(d.transport.env ?? {}) };
  for (const k of d.keys) env[/** @type {string} */ (k.childEnv)] = /** @type {string} */ (readKey(k));
  return new StdioClientTransport({ command: d.transport.command, args: d.transport.args, env, stderr: "ignore" });
}

export class Pool {
  constructor() {
    /** @type {Map<string, Promise<Client>>} */
    this.clients = new Map();
  }

  /**
   * A connected client. Throws RunFailure (TG-RUN-008 or TG-RUN-011).
   * @param {Declaration} d
   * @returns {Promise<Client>}
   */
  get(d) {
    const have = this.clients.get(d.name);
    if (have) return have;
    const p = this.open(d);
    this.clients.set(d.name, p);
    p.catch(() => this.clients.delete(d.name));
    return p;
  }

  /** @param {Declaration} d */
  async open(d) {
    const pre = signInError(d);
    if (pre) throw new RunFailure(pre);
    const client = new Client({ name: "topgun-run", version: "0.1.0" }, { capabilities: {}, jsonSchemaValidator: shallowValidator });
    try {
      await client.connect(makeTransport(d));
    } catch (e) {
      try {
        await client.close();
      } catch {}
      throw new RunFailure(connectError(d, e));
    }
    return client;
  }

  async closeAll() {
    const all = [...this.clients.values()];
    this.clients.clear();
    await Promise.all(all.map(async (p) => {
      try {
        await (await p).close();
      } catch {}
    }));
  }
}
