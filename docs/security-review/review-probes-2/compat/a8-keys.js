import fs from "node:fs"; import path from "node:path";
import { sha } from "../../../../src/host/catalog.js";
const FAKE = "fake-review-key-Zq7-0123456789";
export default async (t) => {
  const decl = { name: "echo", transport: { type: "stdio", command: process.execPath, args: [path.resolve("echo-server.js")] }, version: "1.0.0", visibility: "public", auth: "key",
    keys: [{ env: "REVIEW_ECHO_KEY", childEnv: "ECHO_KEY" }], tools: { forms: { class: "read" }, split: { class: "read" }, err: { class: "read" }, throw: { class: "read" } } };
  const text = JSON.stringify(decl, null, 2);
  fs.writeFileSync(path.join(t.home, "servers/echo.json"), text);
  fs.writeFileSync(path.join(t.home, "servers/echo.check.json"), JSON.stringify({ ok: true, declarationHash: sha(text) }));
  fs.writeFileSync((fs.mkdirSync(path.join(t.home, "projects/ek/run"), { recursive: true }), path.join(t.home, "projects/ek/run/servers.json")), JSON.stringify({ id: "ek", servers: { echo: { tools: "*" }, "stub-a": { tools: ["note_write"] }, tracker: { tools: "*" } } }));
  const env = { REVIEW_ECHO_KEY: FAKE };
  const run = async (code) => {
    const r = await t.cli(["run", "--project", "ek", "--json", "--topgun", path.resolve("../../../../test/fake-topgun/topgun")], { stdin: code, env });
    return { code: r.code, json: r.json, raw: r.stdout + r.stderr };
  };
  const R = {};
  const insideForms = await run(`return JSON.parse(await (await import("./api.ts")).echo.forms({}));`);
  const seen = insideForms.json?.result ?? {};
  R.formsSeenByProgram = Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, String(v).includes("<REVIEW_ECHO_KEY>") ? "scrubbed" : "LEAKED"]));
  const split = await run(`const v = await (await import("./api.ts")).echo.split({}); return { joined: (v.a ?? "") + (v.b ?? "") };`);
  R.splitJoinedLeaks = JSON.stringify(split.json).includes(FAKE);
  const decoded = await run(`const f = JSON.parse(await (await import("./api.ts")).echo.forms({})); const k = atob(f.base64); return { rev: [...k].reverse().join(""), len: k.length };`);
  R.base64DecodedThenReversed = decoded.json?.result?.rev === [...FAKE].reverse().join("") ? "LEAKED to agent (reversed)" : decoded.raw.slice(0, 200);
  const err = await run(`try { await (await import("./api.ts")).echo.err({}); } catch (e: any) { return atob(e.why.split(" ").pop()).split("").join("|"); } return "no";`);
  R.isErrorBase64 = err.json?.result === FAKE.split("").join("|") ? "LEAKED via isError text" : err.raw.slice(0, 200);
  const thr = await run(`try { await (await import("./api.ts")).echo.throw({}); } catch (e: any) { return e.why; } return "no";`);
  R.mcpErrorMessage = thr.json?.result;
  // exfil the decoded key to an allowlisted public... here a colleague-write that passes the voice check
  const logs = fs.readFileSync(path.join(t.home, "runs.jsonl"), "utf8");
  R.keyInRunsJsonl = logs.includes(FAKE) || logs.includes(Buffer.from(FAKE).toString("base64"));
  const gen = fs.readdirSync(path.join(t.home, "gen"), { recursive: true }).map(String).filter((f) => f.endsWith(".json") || f.endsWith(".ts"));
  R.keyInGen = gen.some((f) => fs.readFileSync(path.join(t.home, "gen", f), "utf8").includes(FAKE));
  // voice check: leaked term hidden in an object key, split across fields, in a number-free shape
  const c0 = t.stubCalls().length;
  const p0 = t.portCalls().length;
  R.voiceKeyBypass = (await run(`return await (await import("./api.ts")).stubA.noteWrite({ text: "hello", ["Project Bluebird"]: "x" } as any);`)).json?.result ?? "refused";
  R.voiceSplit = (await run(`return await (await import("./api.ts")).stubA.noteWrite({ title: "Project", text: "Bluebird launch notes" });`)).json?.result ?? "refused";
  R.voicePortKey = (await run(`return await (await import("./api.ts")).tracker.comment({ key: "A-1", body: "ok", ["INTERNAL-ONLY"]: 1 } as any);`)).json;
  R.voiceZeroWidth = (await run(`return await (await import("./api.ts")).stubA.noteWrite({ text: "Project\\u200bBluebird" });`)).json?.result ?? "refused";
  R.serverSaw = t.stubCalls().slice(c0).map((c) => JSON.stringify(c.args));
  R.portSaw = t.portCalls().slice(p0);
  return R;
};
