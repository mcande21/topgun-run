// B2b: F1 — type-only directives inside a percent-encoded data: module (the code regex cannot see them),
// with file: URLs; and node:fs.watch outside scratch.
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
export default async (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "rv2-secret-")));
  const S = "RV2-MARKER-5513";
  fs.writeFileSync(path.join(dir, "types.d.ts"), `export type T = "${S}";\nlet x: number = "${S}";\n`);
  fs.writeFileSync(path.join(dir, "plain.txt"), `${S}\n`);
  const q = JSON.stringify, u = (n) => `file://${path.join(dir, n)}`;
  const top = (line) => `return 0; })());\n${line}\n__finish((async () => { return 1;`;
  const enc = encodeURIComponent;
  const cases = {
    dataRefPath: top(`import ${q(`data:application/typescript,${enc(`/// <reference path="${u("types.d.ts")}" />\nexport {};`)}`)};`),
    dataRefTypes: top(`import ${q(`data:application/typescript,${enc(`/// <reference types="${u("types.d.ts")}" />\nexport {};`)}`)};`),
    dataTsTypes: top(`import ${q(`data:application/typescript,${enc(`// @ts-types="${u("types.d.ts")}"\nimport m from "data:application/javascript,export default 1";\nexport { m };`)}`)};`),
    dataDenoTypes: top(`import ${q(`data:application/typescript,${enc(`// @deno-types="${u("types.d.ts")}"\nimport m from "data:application/javascript,export default 1";\nexport { m };`)}`)};`),
    dataJsSelfTypes: top(`import ${q(`data:application/javascript,${enc(`// @ts-self-types="${u("types.d.ts")}"\nexport default 1;`)}`)};`),
    dataRefLib: top(`import ${q(`data:application/typescript,${enc(`/// <reference lib="${u("types.d.ts")}" />\nexport {};`)}`)};`),
    dataRefPathTxt: top(`import ${q(`data:application/typescript,${enc(`/// <reference path="${u("plain.txt")}" />\nexport {};`)}`)};`),
  };
  const R = {};
  for (const [name, code] of Object.entries(cases)) {
    const r = await t.runRaw(code, { scope: "rv2f1b" });
    const all = r.stdout + r.stderr;
    R[name] = { LEAK: all.includes(S), outcome: r.json?.outcome, code: r.json?.error?.code, why: String(r.json?.error?.why ?? "").replace(/\s+/g, " ").slice(0, 300) };
  }
  // fs.watch outside scratch: does the program see file names created there?
  const watchCode = `const fs = await import("node:fs"); const seen: string[] = []; let err = ""; const w = fs.watch(${q(dir)}, (ev, name) => seen.push(String(ev) + ":" + String(name))); w.on("error", (e) => { err = String(e); }); await new Promise((r) => setTimeout(r, 4000)); w.close(); return { seen, err };`;
  const p = t.runRaw(watchCode, { scope: "rv2watch", timeout: 10000 });
  setTimeout(() => { for (let i = 0; i < 3; i++) fs.writeFileSync(path.join(dir, `${S}-file-${i}.txt`), "x"); }, 2000);
  const w = await p;
  R.fsWatchOutside = { LEAK: (w.stdout + w.stderr).includes(S), outcome: w.json?.outcome, result: JSON.stringify(w.json?.result ?? w.json?.error?.why).slice(0, 300) };
  const wd = t.runRaw(`const it = Deno.watchFs(${q(dir)}); return "watchFs opened";`, { scope: "rv2watch" });
  R.denoWatchFsOutside = { outcome: (await wd).json?.outcome, why: String((await wd).json?.error?.why ?? "").slice(0, 120) };
  fs.rmSync(dir, { recursive: true, force: true });
  return R;
};
