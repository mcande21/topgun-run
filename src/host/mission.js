// Where a port call runs: the worktree of the session's mission, else the runner's start folder.
// The mission is the scope when a worktree carries it, else the latest mission the launch loaded
// ($TOPGUN_HOME/state/<project>/loads/<TOPGUN_LAUNCH_ID>.json, written by the CLI at each load).
// Any read that fails falls back, never throws: a port call still runs, as before, in the start folder.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { worktreeList } from "./ports.js";

const GIT_TIMEOUT_MS = 10_000;
const LAUNCH_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Worktrees found, by start folder and mission, for the life of the process. A miss is not kept: a worktree made later is found. */
const found = new Map();

/**
 * @param {{ topgun: string | null, project: string, scope: string, start: string, env?: NodeJS.ProcessEnv }} o
 * @returns {Promise<string>} an absolute folder
 */
export async function workFolder({ topgun, project, scope, start, env = process.env }) {
  if (!topgun) return start;
  /** @type {Awaited<ReturnType<typeof worktreeList>> | null} */
  let rows = null;
  /** @param {string | null} m */
  const worktreeOf = async (m) => {
    if (!m) return null;
    const hit = found.get(`${start}\0${m}`);
    if (hit && isDir(hit)) return hit;
    found.delete(`${start}\0${m}`);
    rows ??= await worktreeList(topgun, start);
    const row = rows.find((r) => r?.mission === m && r.present);
    const dir = row ? await checked(start, row.worktree) : null;
    if (dir) found.set(`${start}\0${m}`, dir);
    return dir;
  };
  try {
    return (await worktreeOf(scope)) ?? (await worktreeOf(loadedMission(project, env))) ?? start;
  } catch {
    return start;
  }
}

/**
 * The mission of the launch's latest load that names one, or null.
 * @param {string} project @param {NodeJS.ProcessEnv} env
 */
function loadedMission(project, env) {
  const launch = env.TOPGUN_LAUNCH_ID;
  const home = env.TOPGUN_HOME || path.join(env.HOME || os.homedir(), ".topgun");
  if (!launch || !LAUNCH_ID.test(launch)) return null;
  try {
    const rec = JSON.parse(fs.readFileSync(path.join(home, "state", project, "loads", `${launch}.json`), "utf8"));
    const loads = Array.isArray(rec?.loads) ? rec.loads : [];
    const last = loads.findLast((/** @type {any} */ l) => typeof l?.mission === "string" && l.mission);
    return last ? last.mission : null;
  } catch {
    return null;
  }
}

/**
 * The absolute folder of a listed worktree, when it is a worktree of the start folder's repo.
 * @param {string} start @param {string} shown `<repo folder>/.claude/worktrees/<name>`
 */
async function checked(start, shown) {
  const common = await gitCommonDir(start);
  if (!common || typeof shown !== "string" || shown.split("/").includes("..")) return null;
  const dir = path.join(path.dirname(path.dirname(common)), shown);
  if (!isDir(dir)) return null;
  return (await gitCommonDir(dir)) === common ? fs.realpathSync(dir) : null;
}

/** The repo's shared `.git` folder, real path, or null. @param {string} cwd */
function gitCommonDir(cwd) {
  return new Promise((resolve) => {
    execFile("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, timeout: GIT_TIMEOUT_MS }, (err, stdout) => {
      if (err) return resolve(null);
      try {
        resolve(fs.realpathSync(stdout.trim()));
      } catch {
        resolve(null);
      }
    });
  });
}

/** @param {string} p */
function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}
