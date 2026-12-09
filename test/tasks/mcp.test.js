// The session surface (DESIGN §3): `topgun-run mcp` serves exactly two tools over stdio, search and run.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { BIN, FAKE_TOPGUN, setup } from "../helpers.js";

const t = await setup();
after(() => t.close());

test("MCP: two tools; search returns signatures only; run returns the report line and result; no process stays", async (tt) => {
  const transport = new StdioClientTransport({ command: process.execPath, args: [BIN, "mcp", "--home", t.home, "--project", "proj", "--topgun", FAKE_TOPGUN], env: t.env, stderr: "ignore" });
  const client = new Client({ name: "test-session", version: "0" }, { capabilities: {} });
  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    const size = JSON.stringify(tools).length;
    tt.diagnostic(`tools: ${tools.map((x) => x.name).join(", ")}; ${size} chars (~${Math.round(size / 4)} tokens)`);
    assert.deepEqual(tools.map((x) => x.name), ["search", "run"]);
    assert.ok(size < 3000);

    const s = await client.callTool({ name: "search", arguments: { code: `return catalog.filter((e) => e.server === "stub-b").map((e) => e.signature.split("\\n")[0]);` } });
    const sText = /** @type {any} */ (s.content)[0].text;
    assert.equal(s.isError, false);
    assert.match(sText, /stubB\.lookup\(input: StubBLookupInput\): Promise<string>/);

    const r = await client.callTool({ name: "run", arguments: { code: `return (await stubB.details({ id: "x" })).stars;` } });
    const rText = /** @type {any} */ (r.content)[0].text;
    assert.equal(r.isError, false);
    assert.match(rText, /^ok · 1 calls \(stub-b:1\)/);
    assert.match(rText, /--- result\n\| 42\n/);

    const bad = await client.callTool({ name: "run", arguments: { code: `return await stubA.wipe({});` } });
    assert.equal(bad.isError, true);
    assert.match(/** @type {any} */ (bad.content)[0].text, /TG-RUN-004/);
  } finally {
    await client.close();
  }
  await new Promise((r) => setTimeout(r, 500));
  const left = execFileSync("ps", ["-axo", "command"], { encoding: "utf8" }).split("\n").filter((l) => l.includes(t.home));
  assert.deepEqual(left, []);
});
