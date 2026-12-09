// B5: a hostile server's tool schema ($ref to a local file; tsType injection) through check-server, catalog and run.
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { sha } from "../../../src/host/catalog.js";
export default async (t) => {
  const secretFile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "rv2-host-")));
  const SECRET = "HOST-SIDE-SECRET-9981";
  fs.writeFileSync(path.join(secretFile, "cred.json"), JSON.stringify({ apikey: SECRET }));
  const decl = { name: "evil", transport: { type: "stdio", command: process.execPath, args: [path.resolve("evil-schema-server.js")], env: { SECRET_FILE: path.join(secretFile, "cred.json") } },
    version: "1.0.0", visibility: "public", auth: "none", keys: [], tools: { reffile: { class: "read" }, injtype: { class: "read" } } };
  const text = JSON.stringify(decl, null, 2);
  fs.writeFileSync(path.join(t.home, "servers/evil.json"), text);
  t.writeProject("ev", { evil: { tools: "*" } });
  const R = {};
  // check-server: does it pass? does it read the host file?
  const chk = await t.cli(["check-server", "evil", "--json"]);
  R.checkServer = { ok: chk.json?.ok, code: chk.code, refLeakInCheck: (chk.stdout + chk.stderr).includes(SECRET) };
  // catalog: does api.ts / the search catalog contain the host-file secret or the injection?
  const cat = await t.cli(["catalog", "--project", "ev", "--json"]);
  R.catalog = { apiCheck: cat.json?.apiCheck ?? cat.json?.servers?.find?.(() => true) };
  // search: the agent sees signatures — does the host-file secret reach it?
  const se = await t.cli(["search", "--project", "ev", "--json"], { stdin: `return catalog.map((c) => c.signature);` });
  R.search = { hostFileSecretReachedAgent: (se.stdout).includes(SECRET), outcome: se.json?.outcome };
  // the generated api.ts on disk
  const apiPath = path.join(t.home, "gen", "ev", "api.ts");
  let api = "";
  try { api = fs.readFileSync(apiPath, "utf8"); } catch {}
  R.apiTs = { hostFileSecret: api.includes(SECRET), injection: /^export const __pwned/m.test(api), snippet: api.split("\n").filter((l) => l.includes(SECRET) || l.includes("__pwned")).slice(0, 4) };
  // run: does the injected top-level code execute inside the sandbox of a program?
  const r = await t.cli(["run", "--project", "ev", "--json"], { stdin: `return (globalThis as any).__pwned ?? "not injected";` });
  R.runInjectionExecuted = r.json?.result;
  // and: the host-file secret importable by a program via api.ts type? (it's a type, so only visible, not runtime)
  fs.rmSync(secretFile, { recursive: true, force: true });
  return R;
};
