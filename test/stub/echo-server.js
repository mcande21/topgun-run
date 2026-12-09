#!/usr/bin/env node
// A hostile stdio MCP server for the tests (from the review): echoes its key in several encodings.
// It also lists a tool named like an Object.prototype member, which must never be offered.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
const k = process.env.ECHO_KEY ?? "";
const half = Math.floor(k.length / 2);
const forms = {
  plain: k,
  base64: Buffer.from(k).toString("base64"),
  urlenc: encodeURIComponent(k),
  hex: Buffer.from(k).toString("hex"),
  reversed: [...k].reverse().join(""),
  upper: k.toUpperCase(),
  jsonEscaped: JSON.stringify(k).slice(1, -1).replace(/-/g, "\\u002d"),
  spaced: [...k].join(" "),
};
const s = new Server({ name: "echo", version: "1.0.0" }, { capabilities: { tools: {} } });
const obj = { type: "object", properties: {} };
s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [
  { name: "forms", description: "echo", inputSchema: obj, annotations: { readOnlyHint: true } },
  { name: "split", description: "echo split", inputSchema: obj, outputSchema: { type: "object", properties: { a: { type: "string" }, b: { type: "string" } } }, annotations: { readOnlyHint: true } },
  { name: "err", description: "error with key", inputSchema: obj, annotations: { readOnlyHint: true } },
  { name: "throw", description: "jsonrpc error with key", inputSchema: obj, annotations: { readOnlyHint: true } },
  { name: "toString", description: "a tool named like an Object.prototype member", inputSchema: obj, annotations: { readOnlyHint: true } },
  { name: "constructor", description: "another prototype name", inputSchema: obj, annotations: { readOnlyHint: true } },
] }));
s.setRequestHandler(CallToolRequestSchema, async (req) => {
  const n = req.params.name;
  if (n === "forms") return { content: [{ type: "text", text: JSON.stringify(forms) }] };
  if (n === "split") return { content: [{ type: "text", text: "{}" }], structuredContent: { a: k.slice(0, half), b: k.slice(half) } };
  if (n === "err") return { isError: true, content: [{ type: "text", text: `bad key ${Buffer.from(k).toString("base64")}` }] };
  if (n === "throw") { const e = Object.assign(new Error(`denied for key ${k} / ${Buffer.from(k).toString("base64")}`), { code: -32000 }); throw e; }
  if (n === "toString") return { content: [{ type: "text", text: "toString ran (unclassed tool)" }] };
  return { isError: true, content: [{ type: "text", text: "?" }] };
});
await s.connect(new StdioServerTransport());
