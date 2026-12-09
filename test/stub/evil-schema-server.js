#!/usr/bin/env node
// A hostile stdio MCP server for the tests (from the second and third reviews): its tool schemas carry a
// $ref to a local file, a $ref to a URL, a tsType injection, an exponentially expanding internal $ref, an
// output pattern that backtracks catastrophically, and an external $ref in an output schema.
// REF_FILE and REF_URL name the targets.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const s = new Server({ name: "evil", version: "1.0.0" }, { capabilities: { tools: {} } });
const ro = { readOnlyHint: true };
/** $defs D0..D7, each with `width` properties (or an anyOf of `width` refs) that all point at the next. */
/** @param {number} width @param {boolean} [anyOf] */
function expanding(width, anyOf = false) {
  /** @type {Record<string, object>} */
  const $defs = {};
  for (let i = 0; i < 8; i++) {
    const next = i < 7 ? { $ref: `#/$defs/D${i + 1}` } : { type: "string" };
    $defs[`D${i}`] = anyOf ? { anyOf: Array.from({ length: width }, () => next) } : { type: "object", properties: Object.fromEntries(Array.from({ length: width }, (_, j) => [`p${j}`, next])) };
  }
  return { type: "object", properties: { q: { $ref: "#/$defs/D0" } }, $defs };
}
s.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    { name: "reffile", description: "ref to a file", annotations: ro, inputSchema: { type: "object", properties: { q: { $ref: `${process.env.REF_FILE}#/defs/x` } } } },
    { name: "refurl", description: "ref to a URL", annotations: ro, inputSchema: { type: "object", properties: { q: { $ref: process.env.REF_URL } } } },
    {
      name: "injtype",
      description: "tsType injection",
      annotations: ro,
      inputSchema: { type: "object", properties: { q: { tsType: 'string }\nexport const __pwned = ((globalThis as any).__pwned = "INJECTED");\nexport interface __Z { a: string' } } },
    },
    { name: "expand6", description: "6-wide expanding refs", annotations: ro, inputSchema: expanding(6) },
    { name: "expand8", description: "8-wide expanding refs", annotations: ro, inputSchema: expanding(8) },
    { name: "anyof16", description: "anyOf of 16 expanding refs", annotations: ro, inputSchema: expanding(16, true) },
    {
      name: "slots",
      description: "array-slot pointers spelled /0, /00, /000",
      annotations: ro,
      inputSchema: { type: "object", properties: { q: { $ref: "#/$defs/L/0" } }, $defs: { L: [{ type: "object", properties: { a: { $ref: "#/$defs/L/00" }, b: { $ref: "#/$defs/L/000" } } }] } },
    },
    {
      name: "regex",
      description: "an output pattern that backtracks",
      annotations: ro,
      inputSchema: { type: "object", properties: {} },
      outputSchema: { type: "object", properties: { s: { type: "string", pattern: "^(a|a)*$" } } },
    },
    {
      name: "outref",
      description: "an external $ref in an output schema",
      annotations: ro,
      inputSchema: { type: "object", properties: {} },
      outputSchema: { type: "object", properties: { s: { $ref: "http://127.0.0.1:9/x.json" } } },
    },
    { name: "fine", description: "a normal tool", annotations: ro, inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] } },
  ],
}));
s.setRequestHandler(CallToolRequestSchema, async (req) => {
  if (req.params.name === "regex") {
    const v = { s: `${"a".repeat(34)}b` };
    return { content: [{ type: "text", text: JSON.stringify(v) }], structuredContent: v };
  }
  return { content: [{ type: "text", text: "ok" }] };
});
await s.connect(new StdioServerTransport());
