// The session-facing MCP server over stdio: two tools, `search` and `run` (DESIGN §3).
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { execute } from "./runner.js";

export const TOOLS = [
  {
    name: "search",
    description:
      "Find the tools a `run` program can call. Write the body of an async function over `catalog` (array of {server, tool, fn, class, visibility, description, signature, hint, annotations, inputSchema, outputSchema}) and `servers` (status of each server on this project's list). Return only what you need, for example the `signature` of the few matching tools. Runs in the same sandbox as run and makes no tool calls.",
    inputSchema: { type: "object", properties: { code: { type: "string", description: "Body of an async function; `catalog` and `servers` are in scope. Return a value." } }, required: ["code"] },
  },
  {
    name: "run",
    description:
      "Run a TypeScript program against this project's servers. Use it when the work needs three or more calls, or a result you must filter or join; use a direct tool for one or two calls, for code edits, and when each step needs your judgment. Write the body of an async function. Server namespaces are in scope with typed methods (read their signatures with search first); `scratch` is a directory you may read and write, kept for this scope. Tools without an output schema return their text. A failed or refused call throws ToolError {code, what, where, why, fix, retryable}. The program is type-checked first (a type error makes no call), runs with no network, env, subprocess or files outside scratch, and is killed at the deadline (default 30 s). Only console output and the returned value come back, capped at 8,000 characters, after one report line. Send no private or company detail to a public server.",
    inputSchema: {
      type: "object",
      properties: { code: { type: "string", description: "Body of an async function. Return the result." }, timeoutMs: { type: "integer", minimum: 1, maximum: 120000 } },
      required: ["code"],
    },
  },
];

/**
 * @param {import("./catalog.js").Ctx} ctx
 * @param {string} scope
 */
export async function serveMcp(ctx, scope) {
  const server = new Server({ name: "topgun-run", version: "0.1.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const { name, arguments: args = {} } = req.params;
    if (name !== "search" && name !== "run") return { isError: true, content: [{ type: "text", text: `unknown tool ${name}` }] };
    if (typeof args.code !== "string") return { isError: true, content: [{ type: "text", text: "`code` (string) is required" }] };
    const t = args.timeoutMs;
    if (t !== undefined && !(typeof t === "number" && Number.isInteger(t) && t >= 1 && t <= 120_000)) return { isError: true, content: [{ type: "text", text: "`timeoutMs` must be an integer from 1 to 120000" }] };
    const timeoutMs = /** @type {number | undefined} */ (t);
    const r = await execute(ctx, { mode: name, code: args.code, scope, timeoutMs });
    return { isError: r.outcome !== "ok", content: [{ type: "text", text: r.text }] };
  });
  const transport = new StdioServerTransport();
  const closed = new Promise((resolve) => {
    server.onclose = () => resolve(undefined);
    process.stdin.on("end", () => resolve(undefined));
  });
  await server.connect(transport);
  await closed;
  await ctx.pool.closeAll();
}
