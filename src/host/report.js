// What the model receives (one report line, then sections), the output cap (C9), and the numbers-only
// line each run appends to runs.jsonl. Program text arrives already cleaned (keys, paths, controls);
// here it is framed with "| " so only the host writes lines that start a section, and the whole body,
// error included, stays within the cap.
import fs from "node:fs";
import { formatError, runError } from "./errors.js";
import { frame } from "./untrusted.js";

const PER_SERVER_MAX = 120;
const WARNING_ROOM = 400;

/**
 * @typedef {{ calls: number, errors: number, denied: number, bytesIn: number, bytesOut: number, ms: number, cost: number | null,
 *   servers: Record<string, { calls: number, bytes: number, ms: number }> }} Counts
 */

/**
 * @param {{ logs: string[], result: unknown, error: import("./errors.js").RunError | null, cap: number }} o
 * @returns {{ body: string, warning: import("./errors.js").RunError | null, truncated: boolean, output: string }}
 *   output: the output and result sections as sent (cut when truncated)
 */
export function renderBody({ logs, result, error, cap }) {
  let main = "";
  if (logs.length) main += `--- output\n${frame(logs.join("\n"))}\n`;
  if (result !== undefined) main += `--- result\n${frame(typeof result === "string" ? result : JSON.stringify(result, null, 2) ?? String(result))}\n`;
  const errorPart = error ? `--- error\n${formatError(error)}\n` : "";
  if (main.length + errorPart.length <= cap) return { body: main + errorPart, warning: null, truncated: false, output: main };
  const total = main.length;
  const warning = runError("TG-RUN-006", { why: `the output was ${total} chars; the cap is ${cap}`, fix: "Return less: filter or summarise in the program." });
  const tail = `\n--- TRUNCATED (${total} chars; cap ${cap})\n--- warning\n${formatError(warning)}\n`;
  const room = Math.max(0, cap - errorPart.length - Math.max(tail.length, WARNING_ROOM));
  const output = `${main.slice(0, room)}${tail}`;
  return { body: output + errorPart, warning, truncated: true, output };
}

/** @param {string} outcome @param {Counts} c */
export function reportLine(outcome, c) {
  const all = Object.entries(c.servers).map(([k, v]) => `${k}:${v.calls}`).join(",") || "-";
  const per = all.length <= PER_SERVER_MAX ? all : `${all.slice(0, PER_SERVER_MAX)}…`;
  const parts = [outcome, `${c.calls} calls (${per})`, `${c.errors} errors`, `${c.denied} denied`, `${c.bytesIn} B in`, `${c.bytesOut} B out`, `${c.ms} ms`];
  if (c.cost !== null) parts.push(`$${c.cost.toFixed(3)}`);
  return parts.join(" · ");
}

/** @param {string} file @param {object} entry */
export function appendRunLog(file, entry) {
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
}
