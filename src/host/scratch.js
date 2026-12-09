// The scratch dir: the only place a program may read and write (C1), kept per scope (C10).
// Before each run the host walks it once, bounded, and refuses to run when it:
//   - holds a symbolic link or a file with more than one hard link (Deno's path grant follows links), or
//   - is over the size or entry quota (REVIEW F10); the walk itself stops at the entry quota.
// It also resets the dir to 0700, so a program cannot open it to other local users (REVIEW F11).
import fs from "node:fs";
import path from "node:path";
import { realDir, safeName } from "./home.js";

export const SCRATCH_MAX_BYTES = 256 * 1024 * 1024;
export const SCRATCH_MAX_ENTRIES = 20_000;

/** @param {string} scratchRoot @param {string} scope */
export function scratchDir(scratchRoot, scope) {
  const dir = realDir(path.join(scratchRoot, safeName(scope, "scope")));
  fs.chmodSync(dir, 0o700);
  return dir;
}

/**
 * @param {string} dir
 * @returns {{ links: string[], bytes: number, entries: number, overEntries: boolean }} links: paths relative to dir
 */
export function inspectScratch(dir) {
  const out = { links: /** @type {string[]} */ ([]), bytes: 0, entries: 0, overEntries: false };
  const stack = [dir];
  while (stack.length && !out.overEntries) {
    const d = /** @type {string} */ (stack.pop());
    for (const e of fs.readdirSync(d)) {
      if (++out.entries > SCRATCH_MAX_ENTRIES) {
        out.overEntries = true;
        break;
      }
      const p = path.join(d, e);
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) out.links.push(path.relative(dir, p));
      else if (st.isDirectory()) stack.push(p);
      else {
        out.bytes += st.size;
        if (st.nlink > 1) out.links.push(path.relative(dir, p));
      }
    }
  }
  return out;
}
