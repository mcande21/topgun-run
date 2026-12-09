// Credentials live only in the host (C2). A key is read from the macOS keychain or the host's own
// environment by NAME, handed to the upstream connection, and remembered only so it can be scrubbed.
import { execFileSync } from "node:child_process";


/** @param {import("./config.js").KeySpec} spec */
function keyLabel(spec) {
  return spec.env ?? `keychain:${spec.keychain}`;
}

/** Where the person puts the key (for TG-RUN-008). @param {import("./config.js").KeySpec} spec */
export function keyHome(spec) {
  return spec.env
    ? `set ${spec.env} in the environment that starts topgun-run`
    : `add it to the keychain: security add-generic-password -s ${spec.keychain} -a "$USER" -w`;
}

/**
 * The key value, or null when it is absent. The value is registered for scrubbing.
 * @param {import("./config.js").KeySpec} spec
 * @returns {string | null}
 */
export function readKey(spec) {
  let value = null;
  if (spec.env) value = process.env[spec.env] || null;
  else if (spec.keychain) {
    try {
      value = execFileSync("security", ["find-generic-password", "-s", spec.keychain, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 }).trim() || null;
    } catch {
      value = null;
    }
  }
  if (value) remember(value, keyLabel(spec));
  return value;
}

/** True when the key is present, without keeping the value. @param {import("./config.js").KeySpec} spec */
export function hasKey(spec) {
  return readKey(spec) !== null;
}

/**
 * Known keys: the exact encodings to replace, and a normalised form to recognise what is left.
 * @type {Array<{ label: string, forms: string[], patterns: RegExp[], b64: string[], norms: string[] }>}
 */
const keys = [];
const escapeRe = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Below this normalised length a key is only matched exactly (a short key would match by chance). */
const NORM_MIN = 12;

/** Lower-case letters and digits only, after decoding \uXXXX and %XX escapes. @param {string} s */
function norm(s) {
  const unescaped = s
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/%([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  return unescaped.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** base64 of the key when it starts 0, 1 or 2 bytes into a longer encoded string: the stable middle. @param {string} value */
function base64Forms(value) {
  const out = [];
  for (const pad of ["", "\0", "\0\0"]) {
    const b = Buffer.from(pad + value);
    const std = b.toString("base64").replace(/=+$/, "");
    const url = b.toString("base64url");
    // drop the characters the padding bytes touch at the start and the partial group at the end
    const head = Math.ceil((pad.length * 4) / 3);
    const tail = std.length - 4;
    out.push(std.slice(head, tail), url.slice(head, tail));
  }
  return out.filter((f) => f.length >= 8);
}

/** @param {string} value @param {string} label */
function remember(value, label) {
  if (keys.some((k) => k.forms[0] === value)) return;
  const reversed = [...value].reverse().join("");
  const b64 = base64Forms(value);
  const plain = [value, encodeURIComponent(value), reversed, Buffer.from(value).toString("hex")];
  const forms = [...new Set([...plain, ...b64])];
  const patterns = plain.map((f) => new RegExp(escapeRe(f), "gi"));
  const norms = [...new Set([norm(value), norm(reversed), ...forms.slice(3).map(norm)])].filter((n) => n.length >= NORM_MIN);
  keys.push({ label: `<${label}>`, forms, patterns, b64, norms });
}

/**
 * True when the text holds a known key in any form this host recognises.
 * @param {string} text
 */
export function holdsKey(text) {
  const n = norm(text);
  const lower = text.toLowerCase();
  return keys.some((k) => k.forms.some((f) => lower.includes(f.toLowerCase())) || k.norms.some((x) => n.includes(x)));
}

const B64 = /[A-Za-z0-9+/_=-]/;

/**
 * Replace each base64 form with the label, taking the whole base64 run around it so no partial group of
 * the key is left behind. Linear: find, then widen over base64 characters.
 * @param {string} text @param {string} form @param {string} label
 */
function replaceRun(text, form, label) {
  let out = "";
  let from = 0;
  for (let i = text.indexOf(form); i >= 0; i = text.indexOf(form, from)) {
    let a = i;
    let b = i + form.length;
    while (a > from && B64.test(text[a - 1])) a--;
    while (b < text.length && B64.test(text[b])) b++;
    out += text.slice(from, a) + label;
    from = b;
  }
  return out + text.slice(from);
}

/**
 * Replace every known key form in a string; if a key is still recognisable (spaced out, escaped, split
 * by punctuation), withhold the whole string. Applied to every result before it enters the sandbox and
 * to everything the model receives. It cannot catch a transform it does not know (see SECURITY.md).
 * @param {string} text
 */
export function scrub(text) {
  let out = text;
  for (const k of keys) {
    for (const re of k.patterns) out = out.replace(re, k.label);
    for (const f of k.b64) out = replaceRun(out, f, k.label);
  }
  if (!holdsKey(out)) return out;
  const which = keys.filter((k) => k.norms.some((x) => norm(out).includes(x)) || k.forms.some((f) => out.toLowerCase().includes(f.toLowerCase())));
  return `<withheld: this text held a form of ${which.map((k) => k.label).join(", ")}>`;
}

/**
 * Scrub every string inside a JSON value.
 * @param {unknown} v
 * @returns {unknown}
 */
export function scrubDeep(v) {
  if (typeof v === "string") return scrub(v);
  if (Array.isArray(v)) return v.map(scrubDeep);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [scrub(k), scrubDeep(x)]));
  return v;
}
