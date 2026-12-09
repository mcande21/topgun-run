// Everything one command needs: home paths, the project's list, the connection pool, `topgun` and `deno`.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LIMITS, loadProject } from "./config.js";
import { Pool } from "./connections.js";
import { homePaths, projectListFile, realDir } from "./home.js";

const DEFAULT_CONTEXT7 = fileURLToPath(new URL("../../examples/servers/context7.json", import.meta.url));
import { findTopgun } from "./ports.js";

/** @returns {string} the absolute path of `deno` on PATH */
export function findDeno() {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    const p = path.join(dir, "deno");
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch {}
  }
  throw new Error("deno is not on PATH (topgun-run needs Deno 2.x)");
}

/**
 * @param {{ home: string, project: string | import("./config.js").Project, topgun?: string }} o
 * @returns {import("./catalog.js").Ctx}
 */
export function openContext({ home, project, topgun }) {
  const paths = homePaths(realDir(home));
  installDefaults(paths.servers);
  for (const d of [paths.gen, paths.scratch, paths.tmp, paths.denoDir]) fs.mkdirSync(d, { recursive: true });
  const p = typeof project === "string" ? loadProject(projectListFile(paths.home, project), project) : project;
  return { paths, project: p, pool: new Pool(), topgun: findTopgun(topgun), deno: findDeno() };
}

/**
 * A new home gets the Context7 declaration. It is offered once its check passes.
 * @param {string} serversDir
 */
function installDefaults(serversDir) {
  if (fs.existsSync(serversDir)) return;
  fs.mkdirSync(serversDir, { recursive: true });
  fs.copyFileSync(DEFAULT_CONTEXT7, path.join(serversDir, "context7.json"));
}

/**
 * A project that lists one server with every classed tool (used by check-server).
 * @param {string} server
 * @returns {import("./config.js").Project}
 */
export function soloProject(server) {
  const servers = Object.assign(Object.create(null), { [server]: /** @type {{ tools: "*" }} */ ({ tools: "*" }) });
  return { id: `check-${server}`, servers, person: [], limits: { ...LIMITS }, file: "(check-server)", text: JSON.stringify(servers) };
}
