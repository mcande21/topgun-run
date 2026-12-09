// In-process: the host's own objects after hostile runs, and the MCP surface.
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { openContext } from "../../../../src/host/context.js";
import { execute } from "../../../../src/host/runner.js";
import { BIN, FAKE_TOPGUN } from "../../../../test/helpers.js";
const W = `const __w = (s: string) => Deno.stdout.writeSync(new TextEncoder().encode(s));`;
export default async (t) => {
  const R = {};
  const ctx = openContext({ home: t.home, project: "wb", topgun: FAKE_TOPGUN });
  try {
    R.before = { calls: ({}).calls, bytes: ({}).bytes };
    const r = await execute(ctx, { mode: "run", scope: "pp", code: `${W}\n__w("\\u001eRPC " + JSON.stringify({ id: 1, server: "__proto__", tool: "x", args: {}, site: null }) + "\\n");\nconst rd = Deno.stdin.readable.getReader(); await rd.read(); return "sent";` });
    R.run = r.outcome;
    R.after = { calls: ({}).calls, bytes: ({}).bytes, ms: ({}).ms, ownCalls: Object.hasOwn(Object.prototype, "calls") };
    for (const k of ["calls", "bytes", "ms"]) delete Object.prototype[k];
  } finally {
    await ctx.pool.closeAll();
  }
  // MCP surface: a forged DONE that crashes execute(); does the server survive and answer the next call?
  const client = new Client({ name: "review", version: "0" });
  const tr = new StdioClientTransport({ command: process.execPath, args: [BIN, "mcp", "--home", t.home, "--project", "wb", "--topgun", FAKE_TOPGUN, "--scope", "mcp"], env: t.env, stderr: "pipe" });
  await client.connect(tr);
  const call = async (args) => {
    try {
      const r = await client.callTool({ name: "run", arguments: args });
      return { isError: r.isError, text: String(r.content?.[0]?.text).slice(0, 250) };
    } catch (e) {
      return { threw: String(e.message).slice(0, 250) };
    }
  };
  R.mcpCrash = await call({ code: `${W}\n__w("\\u001eDONE " + JSON.stringify({ logs: [], toolError: { code: "TG-RUN-002" } }) + "\\n"); Deno.exit(0);` });
  R.mcpNext = await call({ code: `return 1 + 1;` });
  R.mcpNaNTimeout = await call({ code: `await new Promise((r) => setTimeout(r, 200)); return "slept";`, timeoutMs: 0.5 });
  R.mcpNegTimeout = await call({ code: `return "neg";`, timeoutMs: -5 });
  R.mcpCodeNotString = await call({ code: 42 });
  R.mcpExtraTool = await client.callTool({ name: "exec", arguments: {} }).then((r) => r.content[0].text, (e) => "threw " + e.message);
  // concurrency: two runs at once in one MCP session, same scope
  const [a, b] = await Promise.all([
    call({ code: `await Deno.writeTextFile(scratch + "/c.txt", "A"); await new Promise((r) => setTimeout(r, 800)); return await Deno.readTextFile(scratch + "/c.txt");` }),
    call({ code: `await new Promise((r) => setTimeout(r, 300)); await Deno.writeTextFile(scratch + "/c.txt", "B"); return "wrote B";` }),
  ]);
  R.concurrentSameScope = { a, b };
  await client.close();
  return R;
};
