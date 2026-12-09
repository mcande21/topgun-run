// Supervisor between the host and the Deno sandbox (REVIEW F2): a Deno child must not outlive its host.
// A sync loop in the sandbox cannot notice its parent is gone, so this process watches instead:
// it SIGKILLs Deno when the host is gone (its own parent pid changes), at its own hard deadline (the run
// deadline plus a grace, so a dead host timer cannot leave a run going), or when the host asks (SIGTERM).
// usage: node supervisor.js <hostPid> <hardDeadlineMs> <runDir> <deno> <args...>   (fd 3: Deno's pid goes here)
// Deno's stdin and stdout are this process's own pipes from the host; this process never reads them.
import { spawn } from "node:child_process";
import fs from "node:fs";

const [hostPid, hardMs, runDir, cmd, ...args] = process.argv.slice(2);
const child = spawn(cmd, args, { cwd: runDir, env: process.env, stdio: ["inherit", "inherit", "inherit"] });
// tell the host Deno's pid on fd 3, so the host can kill Deno itself if this process dies (REVIEW-2 N3)
try {
  fs.writeSync(3, `${child.pid}\n`);
} catch {}
const hostGone = () => process.ppid !== Number(hostPid);
const kill = () => {
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
};
const watch = setInterval(() => {
  if (hostGone()) kill();
}, 200);
const hard = setTimeout(kill, Number(hardMs));
for (const sig of /** @type {const} */ (["SIGTERM", "SIGINT", "SIGHUP"])) process.on(sig, kill);

child.on("close", (code, signal) => {
  clearInterval(watch);
  clearTimeout(hard);
  // the host normally removes the run folder; when it is gone, nobody else will
  if (hostGone()) fs.rmSync(runDir, { recursive: true, force: true });
  process.exit(code ?? (signal ? 137 : 1));
});
child.on("error", () => process.exit(1));
