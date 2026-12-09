// T3 and T6 against real servers (DESIGN §10). Run by hand: npm run test:live
// Context7 and AWS Knowledge need no key. Exa needs EXA_API_KEY in the environment (never printed or written).
// Queries are generic public ones: library names and public documentation only.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cliFor, minimalPath } from "../helpers.js";

const EXAMPLES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "examples");
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "topgun-run-live-")));
const hasExa = Boolean(process.env.EXA_API_KEY);
fs.mkdirSync(path.join(home, "servers"));
for (const s of ["context7", "awsdocs", "exa"]) fs.copyFileSync(path.join(EXAMPLES, "servers", `${s}.json`), path.join(home, "servers", `${s}.json`));
fs.mkdirSync(path.join(home, "projects", "live", "run"), { recursive: true });
fs.writeFileSync(
  path.join(home, "projects", "live", "run", "servers.json"),
  JSON.stringify({
    servers: {
      context7: { tools: "*" },
      awsdocs: { tools: ["aws___search_documentation", "aws___read_documentation"] },
      ...(hasExa ? { exa: { tools: ["web_search_exa", "web_fetch_exa"] } } : {}),
    },
  }),
);
/** @type {Record<string, string>} */
const env = { PATH: minimalPath(), HOME: home };
if (hasExa) env.EXA_API_KEY = /** @type {string} */ (process.env.EXA_API_KEY);
const cli = cliFor(home, env);
after(() => fs.rmSync(home, { recursive: true, force: true }));

/** @param {string} code */
const run = async (code) => (await cli(["run", "--project", "live", "--json", "--timeout", "90000"], { stdin: code })).json;

/** Nothing the model or the log sees may hold the key. @param {string} text */
const noKey = (text) => !hasExa || !text.includes(/** @type {string} */ (process.env.EXA_API_KEY));

for (const s of ["context7", "awsdocs", "exa"]) {
  test(`T6 live check-server ${s}`, { skip: s === "exa" && !hasExa ? "EXA_API_KEY is not set" : false, timeout: 180_000 }, async (tt) => {
    const r = await cli(["check-server", s]);
    tt.diagnostic(r.stdout.trim());
    assert.ok(noKey(r.stdout + r.stderr + fs.readFileSync(path.join(home, "servers", `${s}.check.json`), "utf8")));
    assert.equal(r.code, 0);
  });
}

test("T6 live check-server mcp-atlassian", { skip: "needs a real Atlassian site and token (CONFLUENCE_API_TOKEN); see README" }, () => {});

test("T3 live fan-out: 5 libraries through Context7, bytes out far below bytes in", { timeout: 180_000 }, async (tt) => {
  const r = await run(`
const libs = ["zod", "express", "pandas", "tokio", "react-query"];
const lines = await Promise.all(libs.map(async (name) => {
  const ids = await context7.resolveLibraryId({ libraryName: name, query: name + " basic usage" });
  const id = ids.match(/Context7-compatible library ID:\\s*(\\/\\S+)/)?.[1];
  if (!id) return name + ": no library id";
  const docs = await context7.queryDocs({ libraryId: id, query: "What is " + name + " and its main entry point?" });
  const first = docs.split("\\n").map((l) => l.trim()).find((l) => l.length > 40 && !l.startsWith("#") && !l.startsWith("\`\`\`") && !/^(Source|Library)/.test(l)) ?? "";
  return name + " (" + id + "): " + first.slice(0, 120);
}));
// gotcha §12: one known item must parse, or a silent misparse passes as ok
if (!/^zod \\(\\/\\S+\\):/.test(lines[0])) throw new Error("known item misparsed: " + lines[0]);
return lines.join("\\n");`);
  tt.diagnostic(r.report);
  tt.diagnostic(String(r.result ?? r.error?.why));
  assert.equal(r.outcome, "ok", r.error?.why);
  const [bytesIn, bytesOut] = [Number(r.report.match(/(\d+) B in/)[1]), Number(r.report.match(/(\d+) B out/)[1])];
  assert.ok(bytesIn > 10 * bytesOut, `${bytesIn} B in vs ${bytesOut} B out`);
});

test("T3 live join over 3 servers: Exa search, Context7 docs, AWS docs", { skip: hasExa ? false : "EXA_API_KEY is not set", timeout: 180_000 }, async (tt) => {
  const r = await run(`
const hits = await exa.webSearchExa({ query: "Deno runtime permission flags allow-net allow-env", objective: "official documentation pages", numResults: 3 });
const urls = [...hits.matchAll(/^URL:\\s*(\\S+)/gm)].map((m) => m[1]).slice(0, 3);
const [deno, aws] = await Promise.all([
  context7.resolveLibraryId({ libraryName: "deno", query: "permissions" })
    .then((t) => t.match(/Context7-compatible library ID:\\s*(\\/\\S+)/)?.[1])
    .then((id) => id ? context7.queryDocs({ libraryId: id, query: "How do --allow-net and --allow-env work?" }) : ""),
  awsdocs.awsSearchDocumentation({ search_phrase: "Lambda environment variables encryption", limit: 2 }),
]);
const awsTitles = JSON.parse(aws).content.result.map((x: { title: string }) => x.title);
return { urls, denoLinesWithAllow: deno.split("\\n").filter((l) => l.includes("--allow-")).length, awsTitles };`);
  tt.diagnostic(r.report);
  tt.diagnostic(JSON.stringify(r.result ?? r.error));
  assert.equal(r.outcome, "ok", r.error?.why);
  assert.ok(noKey(JSON.stringify(r)));
  assert.match(r.report, /exa:1/);
  assert.match(r.report, /context7:2/);
  assert.match(r.report, /awsdocs:1/);
  assert.ok(r.result.urls.length > 0 && r.result.awsTitles.length > 0);
});

test("T3 live failing calls: a type error, a missing argument past `as any`, a server error", { timeout: 180_000 }, async (tt) => {
  const typeErr = await run(`const r = await context7.queryDocs({ libraryId: 42, query: "x" });\nreturn r;`);
  const missing = await run(`const input = { libraryName: "zod" } as any;\nreturn await context7.resolveLibraryId(input);`);
  const server = await run(`return await context7.queryDocs({ libraryId: "not-an-id", query: "x" });`);
  // gotcha §12: AWS docs answer a bad value with a successful result holding `errorMessage`; only the hint names it
  const soft = await run(`return JSON.parse(await awsdocs.awsSearchDocumentation({ search_phrase: "lambda", limit: -5 })).errorMessage?.split("\\n")[0];`);
  tt.diagnostic(`soft error inside success: outcome ${soft.outcome}, errorMessage: ${soft.result}`);
  for (const [label, r] of [["type error", typeErr], ["missing argument", missing], ["server error", server]]) {
    tt.diagnostic(`${label}: ${r.error?.code} ${r.error?.where.tool ?? "-"} ${r.error?.where.program ?? "-"} · ${r.error?.why.split("\n")[0]} · fix: ${r.error?.fix}`);
  }
  assert.equal(typeErr.error?.code, "TG-RUN-001");
  assert.match(typeErr.report, /0 calls/);
  assert.equal(missing.error?.code, "TG-RUN-007");
  assert.equal(missing.error?.where.program, `program:2:${missing.error?.where.column}`);
  assert.equal(server.error?.code, "TG-RUN-007");
  assert.match(server.error?.why ?? "", /Invalid library ID format/);
  assert.equal(soft.outcome, "ok");
  assert.match(String(soft.result), /validation error/);
});
