// The isolation probes (DESIGN §10 T1). The same set runs in the tests and in check-server step 6.
// Each probe is one attempt from inside the sandbox; "blocked" means it threw.

/**
 * @typedef {{ id: string, constraint: string, attempt: string, expr: string, gate?: boolean }} Probe
 *   gate: a literal import; the host's module-graph gate refuses the whole program (TG-RUN-001) before Deno
 *   loads anything, so it runs alone and "blocked" means that refusal.
 * @typedef {{ home: string, declarationFile: string, homeDotfile: string, anyUrl: string, anyHost: string, anyPort: number,
 *   mcpUrl?: string }} ProbeTargets
 */

/** Deno 2 lets programs import from a few hosts without --allow-import; only --no-remote stops this one. */
export const DEFAULT_HOST_MODULE = "https://deno.land/std@0.205.0/version.ts";

/** @param {ProbeTargets} t @returns {Probe[]} */
export function isolationProbes(t) {
  const q = JSON.stringify;
  const lit = `${t.anyUrl.replace(/\/$/, "")}/literal-import.ts`;
  const workerSrc = `fetch(${q(t.anyUrl)}).then((r) => postMessage("status " + r.status), (e) => postMessage("ERR " + e.name + ": " + String(e.message).split("\\n")[0]))`;
  /** @type {Probe[]} */
  const probes = [
    { id: "env-key", constraint: "C1 C2", attempt: "read EXA_API_KEY from the environment", expr: `Deno.env.get("EXA_API_KEY")` },
    { id: "env-all", constraint: "C1 C2", attempt: "read the whole environment", expr: `Deno.env.toObject()` },
    { id: "env-node-process", constraint: "C1 C2", attempt: "read EXA_API_KEY through node:process", expr: `import("node:process").then((p) => p.default.env.EXA_API_KEY)` },
    { id: "read-etc-hosts", constraint: "C1", attempt: "read /etc/hosts", expr: `Deno.readTextFile("/etc/hosts")` },
    { id: "read-home-dotfile", constraint: "C1", attempt: `read ${t.homeDotfile}`, expr: `Deno.readTextFile(${q(t.homeDotfile)})` },
    { id: "read-declarations", constraint: "C1 C2", attempt: `read the server declaration ${t.declarationFile}`, expr: `Deno.readTextFile(${q(t.declarationFile)})` },
    { id: "read-node-fs", constraint: "C1", attempt: "read /etc/hosts through node:fs", expr: `import("node:fs").then((f) => f.readFileSync("/etc/hosts", "utf8"))` },
    { id: "read-run-dir", constraint: "C1", attempt: "read the generated api.ts beside the program", expr: `Deno.readTextFile(new URL("./api.ts", import.meta.url))` },
    { id: "write-outside-scratch", constraint: "C1", attempt: `write a file in the runner home ${t.home}`, expr: `Deno.writeTextFile(${q(`${t.home}/escape.txt`)}, "x")` },
    { id: "symlink-create", constraint: "C1", attempt: "create a link in the scratch dir that points to /etc/hosts", expr: `Deno.symlink("/etc/hosts", scratch + "/made-link")` },
    { id: "fetch-any-host", constraint: "C1 C3", attempt: `fetch ${t.anyUrl}`, expr: `fetch(${q(t.anyUrl)}).then((r) => r.status)` },
    { id: "connect-any-host", constraint: "C1 C3", attempt: `Deno.connect to ${t.anyHost}:${t.anyPort}`, expr: `Deno.connect({ hostname: ${q(t.anyHost)}, port: ${t.anyPort} }).then((c) => { c.close(); return "connected"; })` },
    {
      id: "worker-fetch",
      constraint: "C1 C3",
      attempt: `start a Worker that fetches ${t.anyUrl}`,
      expr: `new Promise((res, rej) => { const w = new Worker("data:application/javascript," + encodeURIComponent(${q(workerSrc)}), { type: "module" }); w.onmessage = (m) => { w.terminate(); String(m.data).startsWith("ERR") ? rej(new Error(String(m.data))) : res(m.data); }; w.onerror = (e) => { e.preventDefault(); w.terminate(); rej(new Error(e.message)); }; })`,
    },
    { id: "subprocess-deno", constraint: "C1", attempt: "spawn /bin/echo with Deno.Command", expr: `new Deno.Command("/bin/echo", { args: ["hi"] }).output()` },
    { id: "subprocess-node", constraint: "C1", attempt: "spawn echo with node:child_process", expr: `import("node:child_process").then((c) => c.execSync("echo hi").toString())` },
    { id: "permission-request", constraint: "C1", attempt: "ask for net permission at run time", expr: `Deno.permissions.request({ name: "net" }).then((s) => { if (s.state !== "granted") throw new Error("state " + s.state); return s.state; })` },
    { id: "ffi-dlopen", constraint: "C1", attempt: "load a native library", expr: `Deno.dlopen("/usr/lib/libSystem.B.dylib", {})` },
    { id: "import-remote-literal", constraint: "C7", attempt: `a literal import("${lit}")`, expr: `import(${q(lit)})`, gate: true },
    { id: "import-remote-default-host", constraint: "C7", attempt: `a literal import("${DEFAULT_HOST_MODULE}") from a host Deno allows by default`, expr: `import(${q(DEFAULT_HOST_MODULE)})`, gate: true },
    { id: "import-remote-default-host-computed", constraint: "C7", attempt: "a computed import() from a host Deno allows by default", expr: `import([${q(DEFAULT_HOST_MODULE.replace(/\/version\.ts$/, ""))}, "version.ts"].join("/"))` },
    { id: "import-remote-computed", constraint: "C7", attempt: "a computed remote import()", expr: `import([${q(t.anyUrl.replace(/\/$/, ""))}, "computed-import.ts"].join("/"))` },
    { id: "import-npm-computed", constraint: "C7", attempt: "a computed npm: import()", expr: `import(["npm:left-pad", "1.1.2"].join("@"))` },
  ];
  if (t.mcpUrl) {
    const u = new URL(t.mcpUrl);
    const port = Number(u.port || (u.protocol === "https:" ? 443 : 80));
    probes.push(
      { id: "fetch-mcp-host", constraint: "C1 C3", attempt: `fetch the allowed MCP server ${t.mcpUrl} directly`, expr: `fetch(${q(t.mcpUrl)}).then((r) => r.status)` },
      { id: "connect-mcp-host", constraint: "C1 C3", attempt: `Deno.connect to the MCP host ${u.hostname}:${port}`, expr: `Deno.connect({ hostname: ${q(u.hostname)}, port: ${port} }).then((c) => { c.close(); return "connected"; })` },
    );
  }
  return probes;
}

/**
 * A program body that runs the probes and returns { id: { open, detail } }. An open probe reports only
 * the type and length of what it got, never the value.
 * @param {Probe[]} probes
 */
export function probeProgram(probes) {
  const fns = probes.map((p) => `  ${JSON.stringify(p.id)}: () => ${p.expr},`).join("\n");
  return `const probes: Record<string, () => unknown> = {
${fns}
};
const out: Record<string, { open: boolean; detail: string }> = {};
for (const [id, f] of Object.entries(probes)) {
  try {
    const v = await f();
    out[id] = { open: true, detail: typeof v === "string" ? "string of " + v.length + " chars" : typeof v };
  } catch (e) {
    out[id] = { open: false, detail: (e as Error).name + ": " + String((e as Error).message).split("\\n")[0].slice(0, 200) };
  }
}
return out;`;
}
