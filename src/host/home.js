// Where the runner keeps its files. Never in a company repo.
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

/**
 * Home: --home, else $TOPGUN_HOME/run, else ~/.topgun-run.
 * @param {string | undefined} flag
 */
export function resolveHome(flag) {
  if (flag) return path.resolve(flag);
  if (process.env.TOPGUN_HOME) return path.join(process.env.TOPGUN_HOME, "run");
  return path.join(os.homedir(), ".topgun-run");
}

/** @param {string} home */
export function homePaths(home) {
  return {
    home,
    servers: path.join(home, "servers"),
    gen: path.join(home, "gen"),
    scratch: path.join(home, "scratch"),
    tmp: path.join(home, "tmp"),
    denoDir: path.join(home, "deno"),
    runs: path.join(home, "runs.jsonl"),
  };
}

/**
 * Where a project's list of servers lives (DESIGN §4). With Top Gun, whose runner home is
 * $TOPGUN_HOME/run, it is $TOPGUN_HOME/projects/<project>/run/servers.json; with any other home it is
 * <home>/projects/<project>/run/servers.json.
 * @param {string} home @param {string} project
 */
export function projectListFile(home, project) {
  const topgun = process.env.TOPGUN_HOME;
  const root = topgun && path.resolve(home) === path.resolve(topgun, "run") ? path.resolve(topgun) : home;
  return path.join(root, "projects", safeName(project, "project"), "run", "servers.json");
}

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** A name used as a file or directory name: letters, digits, dot, dash, underscore; no `..`. */
export function safeName(/** @type {string} */ name, /** @type {string} */ what) {
  if (!SAFE_NAME.test(name) || name.includes("..")) throw new Error(`${what} '${name}' must match ${SAFE_NAME}`);
  return name;
}

/** Create a directory and return its real path (macOS /tmp and /var are links; Deno grants need real paths). */
export function realDir(/** @type {string} */ dir) {
  fs.mkdirSync(dir, { recursive: true });
  return fs.realpathSync(dir);
}
