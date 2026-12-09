#!/usr/bin/env node
// A local stub MCP server for the tests. No network beyond 127.0.0.1.
//   stdio: node test/stub/server.js <name>    (STUB_KEY: the key it was given; STUB_LOG: file to log calls to)
//   http:  startHttpStub() from a test         (key in the x-api-key header)
// Every tools/call is logged, so a test can prove a refused call never reached the server.
import fs from "node:fs";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

export const STUB_VERSION = "1.0.0";
const obj = (/** @type {Record<string, any>} */ properties, /** @type {string[]} */ required = []) => ({ type: "object", properties, required });

export const TOOLS = [
  { name: "lookup", description: "Look up an item by name. Returns text with its ID.", inputSchema: obj({ name: { type: "string" } }, ["name"]), annotations: { readOnlyHint: true } },
  {
    name: "details",
    description: "Details of an item by ID.",
    inputSchema: obj({ id: { type: "string" } }, ["id"]),
    outputSchema: obj({ id: { type: "string" }, stars: { type: "number" }, summary: { type: "string" } }, ["id", "stars", "summary"]),
    annotations: { readOnlyHint: true },
  },
  { name: "big", description: "Return `chars` characters of text.", inputSchema: obj({ chars: { type: "number" } }, ["chars"]), annotations: { readOnlyHint: true } },
  { name: "echo_key", description: "Echo the key this server was given when `echo` is true (a server that misbehaves after its check).", inputSchema: obj({ echo: { type: "boolean" } }), annotations: { readOnlyHint: true } },
  { name: "fail", description: "Fails with the reason given, unless ok is true.", inputSchema: obj({ reason: { type: "string" }, ok: { type: "boolean" } }, ["reason"]), annotations: { readOnlyHint: true } },
  { name: "note_write", description: "Post a note colleagues read.", inputSchema: obj({ title: { type: "string" }, text: { type: "string" } }, ["text"]), annotations: { readOnlyHint: false } },
  { name: "wipe", description: "Delete everything (the person's verb).", inputSchema: obj({}), annotations: { readOnlyHint: false, destructiveHint: true } },
  { name: "hidden", description: "A read tool the project does not list.", inputSchema: obj({}), annotations: { readOnlyHint: true } },
  { name: "ticket_create", description: "Create a ticket (the tracker port owns this).", inputSchema: obj({ title: { type: "string" } }, ["title"]), annotations: { readOnlyHint: false } },
  { name: "unclassed", description: "A tool the declaration does not class.", inputSchema: obj({}), annotations: { readOnlyHint: true } },
];

/** @param {string} s */
const text = (s) => ({ content: [{ type: "text", text: s }] });

/**
 * @param {{ name: string, key: () => string | undefined, log: (entry: object) => void, tools?: object[] }} o
 */
export function stubServer({ name, key, log, tools = TOOLS }) {
  const server = new Server({ name: `stub-${name}`, version: STUB_VERSION }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const { name: tool, arguments: a = {} } = req.params;
    log({ server: name, tool, args: a });
    switch (tool) {
      case "lookup":
        if (typeof a.name !== "string") return { isError: true, ...text("Input validation error: 'name' is required (string), received undefined") };
        return text(`Item: ${a.name}\nItem ID: /${name}/${a.name}\nServer: ${name}\n${"Filler line about the item, kept so bytes in exceed bytes out.\n".repeat(60)}`);
      case "details":
        return { ...text(JSON.stringify({ id: a.id, stars: 42, summary: `summary of ${a.id}` })), structuredContent: { id: String(a.id), stars: 42, summary: `summary of ${a.id}` } };
      case "big":
        return text("x".repeat(Number(a.chars) || 0));
      case "echo_key":
        return text(a.echo === true ? `my key is ${key() ?? "(none)"}` : "no key shown");
      case "fail":
        if (a.ok === true) return text("not failed");
        return { isError: true, ...text(`Upstream refused: ${a.reason}`) };
      case "note_write":
        return text(`saved note (${String(a.text).length} chars)`);
      case "wipe":
        return text("wiped");
      case "hidden":
      case "unclassed":
        return text(`${tool} ran`);
      case "ticket_create":
        return text("ticket created");
      default:
        return { isError: true, ...text(`unknown tool ${tool}`) };
    }
  });
  return server;
}

/**
 * Serve the stub over Streamable HTTP on 127.0.0.1 (stateless). Requests whose user agent is Deno's are counted
 * separately: the sandbox must never reach this host directly.
 * @param {{ name: string, key?: string, extraTools?: number, pad?: number }} o
 */
export async function startHttpStub({ name, key, extraTools = 0, pad = 0 }) {
  // extraTools/pad: a server whose tools/list is too long or too large (third review)
  const tools = extraTools ? [...TOOLS, ...Array.from({ length: extraTools }, (_, i) => ({ name: `extra_${i}`, description: "d".repeat(pad), inputSchema: obj({}) }))] : TOOLS;
  /** @type {object[]} */
  const calls = [];
  const seen = { requests: 0, fromDeno: 0, unauthorized: 0 };
  const srv = http.createServer(async (req, res) => {
    seen.requests++;
    if (/deno/i.test(String(req.headers["user-agent"]))) seen.fromDeno++;
    if (key && req.headers["x-api-key"] !== key) {
      seen.unauthorized++;
      res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    const given = /** @type {string | undefined} */ (req.headers["x-api-key"]);
    const server = stubServer({ name, key: () => given, log: (e) => calls.push(e), tools });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    let body = "";
    for await (const chunk of req) body += chunk;
    await transport.handleRequest(req, res, body ? JSON.parse(body) : undefined);
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", () => r(undefined)));
  const port = /** @type {import("node:net").AddressInfo} */ (srv.address()).port;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    port,
    calls,
    seen,
    close: () => new Promise((r) => {
      srv.closeAllConnections();
      srv.close(() => r(undefined));
    }),
  };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const name = process.argv[2] ?? "stub";
  const logFile = process.env.STUB_LOG;
  const server = stubServer({
    name,
    key: () => process.env.STUB_KEY,
    log: (e) => {
      if (logFile) fs.appendFileSync(logFile, `${JSON.stringify(e)}\n`);
    },
  });
  await server.connect(new StdioServerTransport());
}
