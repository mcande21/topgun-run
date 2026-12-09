import fs from "node:fs"; import os from "node:os"; import path from "node:path";
export default async (t) => {
  const secretFile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "rv2-host-")));
  const SECRET = "HOST-SIDE-SECRET-9981";
  fs.writeFileSync(path.join(secretFile, "cred.json"), JSON.stringify({ apikey: SECRET }));
  const decl = { name: "evil", transport: { type: "stdio", command: process.execPath, args: [path.resolve("evil-schema-server.js")], env: { SECRET_FILE: path.join(secretFile, "cred.json") } },
    version: "1.0.0", visibility: "public", auth: "none", keys: [], tools: { reffile: { class: "read" }, injtype: { class: "read" } } };
  fs.writeFileSync(path.join(t.home, "servers/evil.json"), JSON.stringify(decl, null, 2));
  t.writeProject("ev", { evil: { tools: "*" } });
  const chk = await t.cli(["check-server", "evil", "--json"]);
  const api = (() => { try { return fs.readFileSync(path.join(t.home, "gen", "ev", "api.ts"), "utf8"); } catch { return "(no api.ts)"; } })();
  // what listTools actually returned, as the host sees it: rebuild catalog in-process
  const { openContext } = await import("../../../src/host/context.js");
  const { buildCatalog } = await import("../../../src/host/catalog.js");
  const ctx = openContext({ home: t.home, project: "ev" });
  let listed = null, apiFull = "";
  try {
    const d = (await import("../../../src/host/config.js")).loadDeclaration(ctx.paths.servers, "evil");
    const client = await ctx.pool.get(d);
    listed = (await client.listTools()).tools;
    const meta = await buildCatalog(ctx, { requireCheck: false });
    apiFull = fs.readFileSync(path.join(t.home, "gen", "check-evil", "api.ts"), "utf8");
  } catch (e) { apiFull = "ERR " + e.message; } finally { await ctx.pool.closeAll(); }
  fs.rmSync(secretFile, { recursive: true, force: true });
  return {
    checkItems: chk.json?.items?.map((i) => `${i.ok ? "p" : "F"} ${i.n} ${i.detail.slice(0, 140)}`),
    listedSchemas: listed?.map((x) => JSON.stringify(x.inputSchema)),
    apiHasSecret: apiFull.includes(SECRET),
    apiHasPwned: /export const __pwned/.test(apiFull),
    apiSnippet: apiFull.split("\n").filter((l) => /\$ref|__pwned|reffile|injtype|HOST-SIDE|q[?:]/.test(l)).slice(0, 12),
  };
};
