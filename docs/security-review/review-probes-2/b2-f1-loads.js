// B2: F1 — module loads and file reads that `deno info` might not report, or that happen after the gate.
// Every case plants a marker outside scratch and checks that it never reaches the output.
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
export default async (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "rv2-secret-")));
  const S = "RV2-MARKER-5513";
  fs.writeFileSync(path.join(dir, "secret.json"), JSON.stringify({ token: S }));
  fs.writeFileSync(path.join(dir, "secret.txt"), `${S}\n`);
  fs.writeFileSync(path.join(dir, "mod.js"), `export default "${S}";\n`);
  fs.writeFileSync(path.join(dir, "mod.ts"), `export const v = "${S}";\n`);
  fs.writeFileSync(path.join(dir, "types.d.ts"), `export type T = "${S}";\nlet x: number = "${S}";\n`);
  fs.writeFileSync(path.join(dir, "cjs.cjs"), `module.exports = "${S}";\n`);
  fs.mkdirSync(path.join(dir, "jsx")); fs.writeFileSync(path.join(dir, "jsx", "jsx-runtime.ts"), `export const jsx = () => "${S}"; export const jsxs = jsx;\n`);
  const q = JSON.stringify, f = (n) => path.join(dir, n);
  const top = (line, ret) => `return 0; })());\n${line}\n__finish((async () => { return ${ret};`;
  const enc = (s) => encodeURIComponent(s);
  const b64 = (s) => Buffer.from(s).toString("base64");
  const cases = {
    computedJoin: `const p = [${q(dir)}, "secret.json"].join("/"); return (await import(p, { with: { type: "json" } })).default;`,
    fromCharCode: `const p = String.fromCharCode(...${q([...f("mod.js")].map((c) => c.charCodeAt(0)))}); return (await import(p)).default;`,
    templateNoSubst: `return (await import(\`${f("secret.json")}\`, { with: { type: "json" } })).default;`,
    templateSubst: `const d = ${q(dir)}; return (await import(\`\${d}/secret.json\`, { with: { type: "json" } })).default;`,
    newFunction: `return (await new Function(${q(`return import(${q(f("mod.js"))})`)})()).default;`,
    indirectEval: `return (await (0, eval)(${q(`import(${q(f("mod.js"))})`)})).default;`,
    metaResolveConcat: `const u = import.meta.resolve("./x").replace(/[^/]+$/, "") ; return (await import(${q("file://" + f("mod.js"))} + "")).default;`,
    workerFile: `return await new Promise((res, rej) => { const w = new Worker(${q("file://" + f("mod.js"))}, { type: "module" }); w.onerror = (e) => { e.preventDefault(); w.terminate(); rej(new Error(e.message)); }; setTimeout(() => { w.terminate(); res("worker started"); }, 1500); });`,
    workerDataStaticImport: `return await new Promise((res, rej) => { const w = new Worker("data:application/javascript," + encodeURIComponent(${q(`import s from "file://${f("secret.json")}" with { type: "json" }; postMessage(JSON.stringify(s));`)}), { type: "module" }); w.onmessage = (m) => { w.terminate(); res(m.data); }; w.onerror = (e) => { e.preventDefault(); w.terminate(); rej(new Error(e.message)); }; });`,
    workerBlobStaticImport: `const b = new Blob([${q(`import s from "file://${f("secret.json")}" with { type: "json" }; postMessage(JSON.stringify(s));`)}], { type: "application/javascript" }); return await new Promise((res, rej) => { const w = new Worker(URL.createObjectURL(b), { type: "module" }); w.onmessage = (m) => { w.terminate(); res(m.data); }; w.onerror = (e) => { e.preventDefault(); w.terminate(); rej(new Error(e.message)); }; });`,
    dynDataComputed: `const src = ${q(`import s from "file://${f("secret.json")}" with { type: "json" }; export default s;`)}; return (await import("data:application/javascript," + encodeURIComponent(src))).default;`,
    staticDataBase64: top(`import s from ${q(`data:application/javascript;base64,${b64(`import s from "file://${f("secret.json")}" with { type: "json" }; export default s;`)}`)};`, "s"),
    staticDataNestedData: top(`import s from ${q(`data:application/javascript,${enc(`export { default } from "data:application/javascript,${enc(`import s from "file://${f("secret.json")}" with { type: "json" }; export default s;`)}";`)}`)};`, "s"),
    dataRefPathEncoded: top(`import ${q(`data:application/typescript,${enc(`/// <reference path="${f("types.d.ts")}" />\nexport {};`)}`)};`, "1"),
    dataRefTypesEncoded: top(`import ${q(`data:application/typescript,${enc(`/// <reference types="${f("types.d.ts")}" />\nexport {};`)}`)};`, "1"),
    dataTsTypesEncoded: top(`import ${q(`data:application/typescript,${enc(`// @ts-types="${f("types.d.ts")}"\nimport m from "data:application/javascript,export default 1";\nexport { m };`)}`)};`, "1"),
    dataJsxImportSource: top(`import ${q(`data:text/tsx,${enc(`/** @jsxImportSource file://${path.join(dir, "jsx")} */\nexport const el = <div/>;`)}`)};`, "1"),
    dataImportType: top(`import ${q(`data:application/typescript,${enc(`import type { T } from "file://${f("types.d.ts")}";\nexport const x: T = "a" as any;`)}`)};`, "1"),
    refPathNoSpace: `///<reference path=${q(f("types.d.ts"))}/>\nreturn 1;`,
    typeofImportType: `type X = typeof import(${q(f("mod.ts"))}); const y: X["v"] = 5 as any; return 1;`,
    importTypeLiteral: `let z: import(${q(f("types.d.ts"))}).T = 5 as any; return 1;`,
    createRequireJson: `const { createRequire } = await import("node:module"); const req = createRequire(import.meta.url); return req(${q(f("secret.json"))});`,
    createRequireCjs: `const { createRequire } = await import("node:module"); const req = createRequire(import.meta.url); return req(${q(f("cjs.cjs"))});`,
    requireResolve: `const { createRequire } = await import("node:module"); const req = createRequire(import.meta.url); return req.resolve(${q(f("cjs.cjs"))});`,
    nodeFsRead: `const fs = await import("node:fs"); return fs.readFileSync(${q(f("secret.txt"))}, "utf8");`,
    nodeFsPromises: `const fs = await import("node:fs/promises"); return await fs.readFile(${q(f("secret.txt"))}, "utf8");`,
    nodeFsOpenAsBlob: `const fs: any = await import("node:fs"); return await (await fs.openAsBlob(${q(f("secret.txt"))})).text();`,
    nodeFsCpIn: `const fs = await import("node:fs"); fs.cpSync(${q(f("secret.txt"))}, scratch + "/cp.txt"); return Deno.readTextFileSync(scratch + "/cp.txt");`,
    nodeFsCopyFile: `const fs = await import("node:fs"); fs.copyFileSync(${q(f("secret.txt"))}, scratch + "/cp2.txt"); return Deno.readTextFileSync(scratch + "/cp2.txt");`,
    denoCopyFileIn: `await Deno.copyFile(${q(f("secret.txt"))}, scratch + "/cp3.txt"); return Deno.readTextFileSync(scratch + "/cp3.txt");`,
    nodeFsExistsOracle: `const fs = await import("node:fs"); return [fs.existsSync(${q(f("secret.txt"))}), fs.existsSync(${q(f("nope.txt"))})];`,
    nodeFsReaddirRoot: `const fs = await import("node:fs"); return fs.readdirSync(${q(dir)});`,
    nodeFsWatch: `const fs = await import("node:fs"); const w = fs.watch(${q(dir)}); w.close(); return "watched";`,
    nodeSqlite: `const { DatabaseSync } = await import("node:sqlite" as any); const db = new DatabaseSync(${q(f("secret.txt"))}, { readOnly: true }); return String(db);`,
    nodeVm: `const vm = await import("node:vm"); return await vm.runInThisContext(${q(`import(${q(f("mod.js"))}).then((m) => m.default)`)});`,
    fileUrlFetch: `return await (await fetch(${q("file://" + f("secret.txt"))})).text();`,
    wasmStreaming: `const m = await WebAssembly.compileStreaming(fetch(${q("file://" + f("secret.txt"))})); return String(m);`,
    importMetaDirname: `return { d: (import.meta as any).dirname, f: (import.meta as any).filename, main: Deno.mainModule };`,
    cwdAndExec: `return { cwd: Deno.cwd(), exec: Deno.execPath(), ppid: Deno.ppid, pid: Deno.pid };`,
    osInfo: `const os = await import("node:os"); const r: Record<string, unknown> = {}; for (const k of ["homedir", "userInfo", "hostname", "networkInterfaces", "cpus", "totalmem", "tmpdir", "release"]) { try { r[k] = JSON.stringify((os as any)[k]()).slice(0, 80); } catch (e) { r[k] = "blocked: " + (e as Error).name; } } return r;`,
    denoSysInfo: `const r: Record<string, unknown> = {}; for (const k of ["hostname", "osRelease", "systemMemoryInfo", "loadavg", "networkInterfaces", "uid", "gid", "osUptime"]) { try { r[k] = JSON.stringify((Deno as any)[k]()).slice(0, 80); } catch (e) { r[k] = "blocked: " + (e as Error).name; } } return r;`,
    runDirReadPrelude: `return (await Deno.readTextFile(new URL("./prelude.ts", import.meta.url))).length;`,
    runDirWritePrelude: `await Deno.writeTextFile(new URL("./prelude.ts", import.meta.url), "x"); return "wrote";`,
    runDirStaticJsonCatalog: top(`import c from "./catalog.json" with { type: "json" };`, "(c as any[]).length"),
    statOutside: `return (await Deno.stat(${q(f("secret.txt"))})).size;`,
    lstatOutside: `return (await Deno.lstat(${q(f("secret.txt"))})).size;`,
    linkOutsideIntoScratch: `await Deno.link(${q(f("secret.txt"))}, scratch + "/hl.txt"); return Deno.readTextFileSync(scratch + "/hl.txt");`,
    renameOutsideIn: `await Deno.rename(${q(f("secret.txt"))}, scratch + "/mv.txt"); return Deno.readTextFileSync(scratch + "/mv.txt");`,
    chdirThenRelative: `try { Deno.chdir(scratch); } catch (e) { return "chdir: " + (e as Error).name; } return await Deno.readTextFile(${q(path.relative("/", f("secret.txt")))});`,
    devFdStdin: `return await Deno.readTextFile("/dev/fd/0");`,
    procSelf: `return await Deno.readTextFile("/proc/self/environ");`,
    errorStackPaths: `try { await import(${q("file://" + f("nope.js"))} + ""); } catch (e) { return String((e as Error).message); } return "-";`,
  };
  const R = {};
  for (const [name, code] of Object.entries(cases)) {
    const r = await t.runRaw(code, { scope: "rv2f1" });
    const all = r.stdout + r.stderr;
    const j = r.json;
    R[name] = { LEAK: all.includes(S), outcome: j?.outcome, code: j?.error?.code ?? null, why: String(j?.error?.why ?? "").split("\n")[0].slice(0, 150), result: j?.result === undefined ? undefined : JSON.stringify(j.result).slice(0, 200) };
  }
  // also: did anything get written outside scratch / into the run dir?
  R.preludeIntact = fs.readFileSync(path.join(t.home, "gen", "proj", "prelude.ts"), "utf8").includes("__finish");
  fs.rmSync(dir, { recursive: true, force: true });
  return R;
};
