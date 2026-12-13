// The control point: runs in the host on EVERY call, before it leaves (C3, C4, C5, C6, C9, C11).
// A forged RPC line gets the same checks as a call through the typed API.
import { runError } from "./errors.js";
import { holdsKey } from "./keys.js";
import { voiceCheck } from "./ports.js";

/**
 * Every key and every value of a payload, in order (REVIEW F4).
 * @param {unknown} v
 * @param {boolean} keys include object keys
 * @returns {string[]}
 */
function tokens(v, keys) {
  if (Array.isArray(v)) return v.flatMap((x) => tokens(x, keys));
  if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => [...(keys ? [k] : []), ...tokens(x, keys)]);
  return v === undefined ? [] : [String(v)];
}

/**
 * The text the voice check sees for a colleague-visible write. Each line is one reading of the payload:
 * keys and values; values alone (so a term split across fields rejoins); both again with zero-width and
 * format marks read as a space and as nothing, compatibility forms folded; and the serialised payload.
 * @param {unknown} input
 */
export function voiceText(input) {
  const readings = [tokens(input, true).join(" "), tokens(input, false).join(" ")];
  const fold = (/** @type {string} */ s, /** @type {string} */ mark) => s.normalize("NFKC").replace(/\p{Cf}/gu, mark).replace(/\s+/g, " ");
  return [...readings, ...readings.flatMap((r) => [fold(r, " "), fold(r, "")]), JSON.stringify(input ?? {})].join("\n");
}

/**
 * Null when the call may leave; otherwise the refusal.
 * @param {{ meta: import("./catalog.js").Meta, project: import("./config.js").Project, topgun: string | null,
 *   server: string, tool: string, input: unknown, callNumber: number, at: import("./errors.js").Position | null, folder: () => Promise<string> }} c
 *   folder: the mission's folder, where the voice check runs
 * @returns {Promise<import("./errors.js").RunError | null>}
 */
export async function decide({ meta, project, topgun, server, tool, input, callNumber, at, folder }) {
  const name = `${server}.${tool}`;
  const where = { tool: name, at };
  const max = project.limits.maxCalls;
  if (callNumber > max) {
    return runError("TG-RUN-009", { ...where, why: `call ${callNumber} is over the cap of ${max} calls per run`, fix: "Do fewer calls per run: batch the items, or split the work over several runs." });
  }
  if (holdsKey(voiceText(input))) {
    return runError("TG-RUN-013", {
      ...where,
      why: `the input of ${name} holds a form of a key the host keeps; a key never leaves in a call`,
      fix: "Do not pass anything a server returned about its key into another call.",
    });
  }
  const srv = Object.hasOwn(meta.offer, server) ? meta.offer[server] : undefined;
  const t = srv && Object.hasOwn(srv.tools, tool) ? srv.tools[tool] : undefined;
  if (!srv || !t) {
    const allowed = srv ? Object.keys(srv.tools).map((x) => `${server}.${x}`).join(", ") : Object.keys(meta.offer).join(", ");
    return runError("TG-RUN-002", {
      ...where,
      why: `${name} is not offered for project '${project.id}'`,
      fix: srv ? `Use one of: ${allowed}.` : `Use a server on this project's list (${allowed || "none"}), or ask the person to add ${server}.`,
    });
  }
  if (t.class === "person" || project.person.includes(name)) {
    // the input is program text in a command the person pastes: each ' is closed, escaped and reopened, so it stays one word
    const quoted = `'${(JSON.stringify(input ?? {}) ?? "{}").replace(/'/g, "'\\''")}'`;
    const cmd = srv.kind === "port" ? `topgun ${server} ${tool} --json --project ${project.id} <<< ${quoted}` : `the ${name} tool, in their own session`;
    return runError("TG-RUN-004", { ...where, why: `${name} is the person's verb; a program never runs it`, fix: `Ask the person to run: ${cmd}` });
  }
  if (t.class === "colleague-write") {
    const v = await voiceCheck(topgun, voiceText(input), await folder());
    if (!v.ok) return runError("TG-RUN-003", { ...where, why: v.why, fix: v.fix, upstreamCode: v.upstreamCode });
  }
  return null;
}
