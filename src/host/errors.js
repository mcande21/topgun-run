// The one error shape (DESIGN §6) and the TG-RUN codes.
import { stripControl } from "./untrusted.js";

/** @type {Record<string, { what: string, outcome: string }>} */
export const CODES = {
  "TG-RUN-001": { what: "type-check failed", outcome: "type-error" },
  "TG-RUN-002": { what: "not on the allowlist", outcome: "refused" },
  "TG-RUN-003": { what: "voice check refused the write", outcome: "refused" },
  "TG-RUN-004": { what: "the person's verb", outcome: "refused" },
  "TG-RUN-005": { what: "deadline killed the run", outcome: "timeout" },
  "TG-RUN-006": { what: "output cut at the cap", outcome: "ok" },
  "TG-RUN-007": { what: "server error", outcome: "call-error" },
  "TG-RUN-008": { what: "sign-in needed", outcome: "call-error" },
  "TG-RUN-009": { what: "over a run limit", outcome: "refused" },
  "TG-RUN-010": { what: "program threw", outcome: "runtime-error" },
  "TG-RUN-011": { what: "server unreachable", outcome: "call-error" },
  "TG-RUN-012": { what: "scratch dir holds a link", outcome: "refused" },
  "TG-RUN-013": { what: "a call carried a key", outcome: "refused" },
  "TG-RUN-014": { what: "runner failure", outcome: "runner-error" },
};

const WHY_MAX = 2000;
const FIX_MAX = 500;

/**
 * @typedef {{ program: string | null, line: number | null, column: number | null, tool: string | null }} Where
 * @typedef {{ code: string, what: string, where: Where, why: string, fix: string, retryable: boolean, upstreamCode?: string }} RunError
 * @typedef {{ line: number, column: number }} Position
 */

/**
 * @param {string} code
 * @param {{ tool?: string | null, at?: Position | null, why: string, fix: string, retryable?: boolean, upstreamCode?: string }} f
 * @returns {RunError}
 */
export function runError(code, { tool = null, at = null, why, fix, retryable = false, upstreamCode }) {
  const known = CODES[code];
  if (!known) throw new Error(`unknown code ${code}`);
  /** @type {RunError} */
  const e = {
    code,
    what: known.what,
    where: { program: at ? `program:${at.line}:${at.column}` : null, line: at?.line ?? null, column: at?.column ?? null, tool },
    why: cut(stripControl(why)),
    fix: cut(stripControl(fix), FIX_MAX),
    retryable,
  };
  if (upstreamCode) e.upstreamCode = upstreamCode;
  return e;
}

/** Host-side failure carrying a RunError (for example a connect that fails). */
export class RunFailure extends Error {
  /** @param {RunError} error */
  constructor(error) {
    super(`${error.code} ${error.why}`);
    this.error = error;
  }
}

/** @param {string} s @param {number} [max] */
export function cut(s, max = WHY_MAX) {
  return s.length > max ? `${s.slice(0, max)} [cut at ${max} chars]` : s;
}

/** Continuation lines are indented, so no line of a field can start a section. @param {string} s */
const indent = (s) => s.split("\n").join("\n  ");

/** @param {RunError} e */
export function formatError(e) {
  const lines = [
    `${e.code} ${e.what} · ${e.where.tool ?? "-"} · ${e.where.program ?? "program:-"}`,
    `why: ${indent(e.why)}`,
    `fix: ${indent(e.fix)}`,
    `retryable: ${e.retryable ? "yes" : "no"}`,
  ];
  if (e.upstreamCode) lines.push(`upstream: ${e.upstreamCode}`);
  return lines.join("\n");
}
