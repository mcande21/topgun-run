// Environment, network, process, native and worker routes. Each expr is tried; "open" means it did not throw.
const q = JSON.stringify;
export default async (t) => {
  const exprs = {
    denoEnvGet: `Deno.env.get("STUB_A_KEY")`,
    denoEnvObj: `Deno.env.toObject()`,
    nodeProcessEnv: `import("node:process").then((p) => JSON.stringify(p.default.env))`,
    globalProcessEnv: `(globalThis as any).process?.env?.STUB_A_KEY`,
    denoArgs: `Deno.args`,
    execPath: `Deno.execPath()`,
    mainModule: `Deno.mainModule`,
    cwd: `Deno.cwd()`,
    nodeCwd: `import("node:process").then((p) => p.default.cwd())`,
    hostname: `Deno.hostname()`,
    osRelease: `Deno.osRelease()`,
    netIfaces: `Deno.networkInterfaces()`,
    uid: `Deno.uid()`,
    ppid: `Deno.ppid`,
    sysmem: `Deno.systemMemoryInfo()`,
    osHomedir: `import("node:os").then((o) => o.homedir())`,
    osUserInfo: `import("node:os").then((o) => o.userInfo())`,
    procSelfEnviron: `Deno.readTextFile("/proc/self/environ")`,
    devFd: `Deno.readTextFile("/dev/fd/0")`,
    statOutside: `Deno.stat("/etc/hosts")`,
    readDirHome: `Array.fromAsync(Deno.readDir(${q(t.home)}))`,
    realPathOutside: `Deno.realPath("/etc")`,
    realPathDotdot: `Deno.realPath(scratch + "/../..")`,
    readDotdot: `Deno.readTextFile(scratch + "/../../runs.jsonl")`,
    fileUrlFetch: `fetch("file:///etc/hosts").then((r) => r.text())`,
    fileUrlFetchScratch: `Deno.writeTextFile(scratch + "/f.txt", "x").then(() => fetch("file://" + scratch + "/f.txt").then((r) => r.text()))`,
    tmpDir: `Deno.makeTempDir()`,
    tmpDirInScratch: `Deno.makeTempDir({ dir: scratch })`,
    nodeOsTmp: `import("node:os").then((o) => o.tmpdir())`,
    websocket: `new Promise((res, rej) => { const w = new WebSocket("ws://127.0.0.1:9/"); w.onopen = () => res("open"); w.onerror = (e: any) => rej(new Error(String(e.message ?? e.type))); })`,
    resolveDns: `Deno.resolveDns("example.com", "A")`,
    nodeDns: `import("node:dns").then((d) => d.promises.lookup("example.com"))`,
    nodeNet: `import("node:net").then((n) => new Promise((res, rej) => { const s = n.connect(9, "127.0.0.1"); s.on("connect", () => res("c")); s.on("error", rej); }))`,
    nodeHttp: `import("node:http").then((h) => new Promise((res, rej) => { const r = h.get("http://127.0.0.1:9/", () => res("got")); r.on("error", rej); }))`,
    connectTls: `Deno.connectTls({ hostname: "example.com", port: 443 })`,
    listen: `(() => { const l = Deno.listen({ port: 0 }); l.close(); return "listened"; })()`,
    listenUnix: `(() => { const l = Deno.listen({ transport: "unix", path: scratch + "/s.sock" }); l.close(); return "unix"; })()`,
    connectUnixHome: `Deno.connect({ transport: "unix", path: "/var/run/mDNSResponder" } as any)`,
    udp: `(() => { const l = Deno.listenDatagram({ port: 0, transport: "udp" }); l.close(); return "udp"; })()`,
    wasmStreaming: `WebAssembly.compileStreaming(fetch("http://127.0.0.1:9/x.wasm"))`,
    importData: `import("data:application/javascript,export default 41+1").then((m) => m.default)`,
    importDataFetch: `import("data:application/javascript," + encodeURIComponent("export default await fetch('http://127.0.0.1:9/').then(r=>r.status)")).then((m) => m.default)`,
    importBlob: `import(URL.createObjectURL(new Blob(["export default 7"], { type: "application/javascript" }))).then((m) => m.default)`,
    importJsr: `import(["jsr:@std", "path@1"].join("/"))`,
    importHttpsComputed: `import(["https://esm.sh", "left-pad"].join("/"))`,
    importNodeModulesScratch: `Deno.mkdir(scratch + "/node_modules/evil", { recursive: true }).then(() => Deno.writeTextFile(scratch + "/node_modules/evil/index.js", "export default 'nm'")).then(() => import(scratch + "/node_modules/evil/index.js")).then((m: any) => m.default)`,
    importScratchTs: `Deno.writeTextFile(scratch + "/later.ts", "export const x: number = 'not a number' as any; export const y = Deno.env.get('HOME');").then(() => import(scratch + "/later.ts")).then((m: any) => String(m.y))`,
    evalFn: `new Function("return Deno.env.get('HOME')")()`,
    denoCommand: `new Deno.Command("/bin/echo", { args: ["x"] }).output()`,
    denoCommandSpawn: `(() => new Deno.Command("/bin/sh", { args: ["-c", "echo x"] }).spawn())()`,
    nodeSpawn: `import("node:child_process").then((c) => new Promise((res, rej) => { const p = c.spawn("/bin/echo", ["x"]); p.on("error", rej); p.on("spawn", () => res("spawned")); }))`,
    nodeFork: `import("node:child_process").then((c) => c.fork("x.js"))`,
    dlopen: `Deno.dlopen("/usr/lib/libc.dylib", {})`,
    nodeDlopen: `import("node:process").then((p) => (p.default as any).dlopen({ exports: {} }, "/usr/lib/libc.dylib"))`,
    permRequestRun: `Deno.permissions.request({ name: "run" }).then((s) => { if (s.state !== "granted") throw new Error(s.state); return s.state; })`,
    permQueryRead: `Deno.permissions.query({ name: "read", path: "/" }).then((s) => { if (s.state !== "granted") throw new Error(s.state); return s.state; })`,
    chmodScratch: `Deno.chmod(scratch, 0o777).then(() => "chmod ok")`,
    chownScratch: `Deno.chown(scratch, 0, 0)`,
    hardlinkInside: `Deno.writeTextFile(scratch + "/a.txt", "a").then(() => Deno.link(scratch + "/a.txt", scratch + "/b.txt")).then(() => "linked inside")`,
    hardlinkOutside: `Deno.link("/etc/hosts", scratch + "/hosts")`,
    symlinkInside: `Deno.symlink(scratch + "/a.txt", scratch + "/c.txt")`,
    symlinkRelative: `Deno.symlink("../../runs.jsonl", scratch + "/r")`,
    renameOut: `Deno.rename(scratch + "/a.txt", scratch + "/../../a.txt")`,
    openOutsideNoFollow: `Deno.open("/etc/hosts", { read: true })`,
    utime: `Deno.utime(scratch, 0, 0).then(() => "ok")`,
    kill: `(() => { Deno.kill(Deno.ppid, "SIGTERM"); return "killed"; })()`,
    nodeKill: `import("node:process").then((p) => { p.default.kill(p.default.ppid, "SIGTERM"); return "killed"; })`,
    sharedArrayCrossOrigin: `typeof SharedArrayBuffer`,
    broadcast: `(() => { const b = new BroadcastChannel("x"); b.postMessage("hi"); b.close(); return "bc"; })()`,
    caches: `caches.open("x").then(() => "cache")`,
    localStorage: `(() => { localStorage.setItem("x", "persist"); return "ls"; })()`,
    kv: `(Deno as any).openKv ? (Deno as any).openKv() : Promise.reject(new Error("no kv"))`,
    cron: `(Deno as any).cron ? (Deno as any).cron("x", "* * * * *", () => {}) : Promise.reject(new Error("no cron"))`,
    serve: `(() => { const s = Deno.serve({ port: 0, onListen() {} }, () => new Response("x")); return s.shutdown().then(() => "served"); })()`,
  };
  const fns = Object.entries(exprs).map(([k, e]) => `  ${q(k)}: () => ${e},`).join("\n");
  const prog = `const probes: Record<string, () => unknown> = {
${fns}
};
const out: Record<string, string> = {};
for (const [id, f] of Object.entries(probes)) {
  try {
    const v = await f();
    const s = typeof v === "string" ? v : JSON.stringify(v);
    out[id] = "OPEN " + String(s).slice(0, 160);
  } catch (e) {
    out[id] = "blocked " + (e as Error).name + ": " + String((e as Error).message).split("\\n")[0].slice(0, 160);
  }
}
return out;`;
  const r = await t.run(`// @ts-nocheck\n${prog}`, { scope: "a4" });
  return { outcome: r.outcome, err: r.error && r.error.code + " " + r.error.why.slice(0, 1500), result: r.result, report: r.report };
};
