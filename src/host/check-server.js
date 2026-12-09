// The per-server check (DESIGN §4). A server is offered for a project only after this passes
// for its current declaration; the result is kept beside the declaration as <name>.check.json.
import fs from "node:fs";
import os from "node:os";
import { buildCatalog, checkFile, sha, toolListTooLarge } from "./catalog.js";
import { loadDeclaration } from "./config.js";
import { signInError } from "./connections.js";
import { openContext, soloProject } from "./context.js";
import { RunFailure } from "./errors.js";
import { holdsKey, scrub } from "./keys.js";
import { isolationProbes, probeProgram } from "./probes.js";
import { execute } from "./runner.js";
import { camel } from "./typegen.js";

/** @typedef {{ n: number, name: string, ok: boolean, detail: string }} Item */

/**
 * @param {{ home: string, name: string }} o
 */
export async function checkServer({ home, name }) {
  const ctx = openContext({ home, project: soloProject(name) });
  /** @type {Item[]} */
  const items = [];
  /** @type {Record<string, string>} */
  const samples = {};
  const stats = { tools: 0, withOutputSchema: 0, rawDefChars: 0, offered: 0 };
  let version = "(not connected)";
  const d = loadDeclaration(ctx.paths.servers, name);
  /** @param {number} n @param {string} label @param {boolean} ok @param {string} detail */
  const item = (n, label, ok, detail) => items.push({ n, name: label, ok, detail: scrub(detail) });

  try {
    // 1. connect at the pinned version
    const pre = signInError(d);
    if (pre) {
      item(1, "connect at the pinned version", false, `${pre.code} ${pre.why}. ${pre.fix}`);
      return finish();
    }
    let client;
    try {
      client = await ctx.pool.get(d);
    } catch (e) {
      const err = e instanceof RunFailure ? e.error : null;
      item(1, "connect at the pinned version", false, err ? `${err.code} ${err.why}. ${err.fix}` : String(e));
      return finish();
    }
    version = client.getServerVersion()?.version ?? "(none)";
    item(1, "connect at the pinned version", version === d.version, `server reports ${version}; pinned ${d.version}`);

    // 2. list tools
    const listed = (await client.listTools()).tools;
    stats.tools = listed.length;
    stats.withOutputSchema = listed.filter((t) => t.outputSchema).length;
    stats.rawDefChars = JSON.stringify(listed).length;
    const tooLarge = toolListTooLarge(listed);
    item(2, "list tools", listed.length > 0 && !tooLarge, tooLarge ?? `${stats.tools} tools, ${stats.withOutputSchema} with an output schema, ${stats.rawDefChars} chars of definitions`);
    if (tooLarge) return finish();

    // 3. generate types and deno check them
    const meta = await buildCatalog(ctx, { requireCheck: false });
    const offered = meta.offer[name]?.tools ?? {};
    stats.offered = Object.keys(offered).length;
    const refused = (meta.rejected ?? []).filter((r) => r.server === name);
    item(
      3,
      "schemas accepted; types generated; deno check passes",
      meta.apiCheck === "ok" && stats.offered > 0 && refused.length === 0,
      refused.length
        ? `schemas refused (the server is not trusted until they are fixed): ${refused.map((r) => `${r.tool}: ${r.why}`).join("; ")}`
        : meta.apiCheck === "ok" ? `${stats.offered} tools offered, ${meta.apiChars} chars of types` : meta.apiCheck,
    );

    // 4. one real read call per offered tool without a schema; its hint is written
    const noSchema = listed.filter((t) => offered[t.name]?.class === "read" && !t.outputSchema);
    const problems = [];
    for (const t of noSchema) {
      const td = d.tools[t.name];
      if (!td.probe) {
        problems.push(`${t.name}: add a "probe" input to the declaration`);
        continue;
      }
      try {
        const res = await client.callTool({ name: t.name, arguments: td.probe });
        const text = (/** @type {Array<{ type: string, text?: string }>} */ (res.content ?? [])).filter((x) => x.type === "text").map((x) => x.text).join("\n");
        samples[t.name] = scrub(text.slice(0, 400));
        if (holdsKey(text)) problems.push(`${t.name}: returns its own key (in some encoding); a server that does this is not offered`);
        if (res.isError) problems.push(`${t.name}: the probe call failed: ${text.slice(0, 200)}`);
        if (!td.hint) problems.push(`${t.name}: write a "hint" (what the text looks like; its soft-error pattern). Sample: ${text.slice(0, 160).replace(/\s+/g, " ")}`);
      } catch (e) {
        problems.push(`${t.name}: ${/** @type {Error} */ (e).message}`);
      }
    }
    item(4, "one real read call per tool without a schema; hint written", problems.length === 0, problems.length ? problems.join("\n") : `${noSchema.length} tools called, each has a hint`);

    // 5. one failing call returns the §6 shape
    const target = listed.find((t) => offered[t.name]?.class === "read" && (t.inputSchema?.required ?? []).length > 0);
    if (!target) {
      item(5, "a failing call returns the §6 shape", true, "skipped: no offered read tool has a required input");
    } else {
      const r = await execute(ctx, { mode: "run", code: `return await ${camel(name)}.${camel(target.name)}({} as any);`, scope: `check-${name}` });
      const e = r.error;
      const ok = Boolean(e && ["TG-RUN-007", "TG-RUN-011"].includes(e.code) && e.where.program && e.where.tool && e.why && e.fix);
      item(5, "a failing call returns the §6 shape", ok, e ? `${e.code} at ${e.where.program} on ${e.where.tool}: ${e.why.slice(0, 200)}` : `no error: ${r.report}`);
    }

    // 6. every possible write is classed; the isolation probes still pass with the server attached
    const unclassed = listed.filter((t) => !Object.hasOwn(d.tools, t.name) && t.annotations?.readOnlyHint !== true && !meta.servers[0]?.notOffered?.[t.name]?.startsWith("owned by"));
    const probes = isolationProbes({
      home: ctx.paths.home,
      declarationFile: d.file,
      homeDotfile: `${os.homedir()}/.zshrc`,
      anyUrl: "https://example.com/",
      anyHost: "example.com",
      anyPort: 443,
      mcpUrl: d.transport.type === "http" ? d.transport.url : undefined,
    });
    const r = await execute(ctx, { mode: "run", code: probeProgram(probes.filter((p) => !p.gate)), scope: `check-${name}` });
    const res = /** @type {Record<string, { open: boolean, detail: string }> | undefined} */ (r.result);
    const open = res ? Object.entries(res).filter(([, v]) => v.open).map(([k]) => k) : ["(probe run failed)"];
    for (const p of probes.filter((x) => x.gate)) {
      const g = await execute(ctx, { mode: "run", code: probeProgram([p]), scope: `check-${name}` });
      if (g.error?.code !== "TG-RUN-001") open.push(p.id);
    }
    item(
      6,
      "writes classed; isolation probes blocked",
      unclassed.length === 0 && open.length === 0,
      [
        unclassed.length ? `class these tools (they may write): ${unclassed.map((t) => t.name).join(", ")}` : "every possible write is classed",
        open.length ? `OPEN probes: ${open.join(", ")} ${r.error ? r.error.why : ""}` : `${probes.length} probes blocked`,
      ].join("; "),
    );
    return finish();
  } finally {
    await ctx.pool.closeAll();
  }

  function finish() {
    const ok = items.length === 6 && items.every((i) => i.ok);
    const out = { ok, server: name, at: new Date().toISOString(), declarationHash: sha(d.text), version, stats, items, samples };
    fs.writeFileSync(checkFile(ctx.paths.servers, name), JSON.stringify(out, null, 2));
    return out;
  }
}
