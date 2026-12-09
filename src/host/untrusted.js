// Everything that comes from the program is untrusted (REVIEW F3, F8, F9): parsed into null-prototype
// objects, stripped of control characters, and framed so it cannot pass as a host section.

/** Parse JSON with every object null-prototype, so `__proto__` and friends are plain keys. @param {string} text */
export function parseUntrusted(text) {
  return JSON.parse(text, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.assign(Object.create(null), v) : v));
}

// C0 and C1 controls, DEL, and bidi/format controls that can hide or reorder text; \n and \t stay.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g;

/** @param {string} text */
export function stripControl(text) {
  return text.replace(CONTROL, "");
}

/** Program text under a host section: every line starts with "| ", so no line can start a section. @param {string} text */
export function frame(text) {
  return text.split("\n").map((l) => `| ${l}`).join("\n");
}

/** A name from the program, made safe to print in one short field. @param {unknown} v */
export function label(v) {
  const s = stripControl(typeof v === "string" ? v : "(not a name)").replace(/\s+/g, " ");
  return s.length > 64 ? `${s.slice(0, 64)}…` : s;
}
