// A server's tool schema is untrusted input to the trusted host (REVIEW-2 N1, N2). This module turns it into
// a TypeScript type with no file, network or code path at all:
//   - bounds first: serialised size, nesting depth, properties per object, total nodes;
//   - `$ref` must be an internal JSON pointer (`#/...`), resolved here with a depth bound; anything else
//     rejects the tool;
//   - only an allowlisted subset of JSON Schema is read; every other keyword (tsType, tsEnumNames, x-...,
//     format, ...) is ignored, so nothing in a schema is ever copied into code;
//   - names and literals are printed only through JSON.stringify; descriptions only inside a comment with
//     `*/` broken and control characters removed.
//   - output is linear in the schema: each `$ref` target is a named type, emitted once; steps, size and
//     time are capped (third review).
// The printed types are still parsed and checked to be declarations only (typegen.js verifyTypes).

export const SCHEMA_LIMITS = { bytes: 256_000, depth: 32, propertiesPerObject: 500, nodes: 20_000, unionMembers: 64, description: 500, steps: 20_000, typesPerTool: 32_000, nesting: 200 };

export class SchemaRejected extends Error {}

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const has = (/** @type {object} */ o, /** @type {string} */ k) => Object.hasOwn(o, k);

/**
 * Refuse a schema that is too big, too deep, too wide, or names anything outside itself.
 * @param {unknown} schema
 */
export function checkSchema(schema) {
  const text = JSON.stringify(schema ?? {});
  if (text.length > SCHEMA_LIMITS.bytes) throw new SchemaRejected(`the schema is ${text.length} chars; the limit is ${SCHEMA_LIMITS.bytes}`);
  let nodes = 0;
  /** @type {Array<[unknown, number]>} */
  const stack = [[schema, 0]];
  while (stack.length) {
    const [v, depth] = /** @type {[unknown, number]} */ (stack.pop());
    if (++nodes > SCHEMA_LIMITS.nodes) throw new SchemaRejected(`the schema has more than ${SCHEMA_LIMITS.nodes} nodes`);
    if (depth > SCHEMA_LIMITS.depth) throw new SchemaRejected(`the schema nests deeper than ${SCHEMA_LIMITS.depth}`);
    if (Array.isArray(v)) for (const x of v) stack.push([x, depth + 1]);
    else if (isObj(v)) {
      if (has(v, "$ref")) {
        const ref = v.$ref;
        if (typeof ref !== "string" || !(ref === "#" || ref.startsWith("#/"))) throw new SchemaRejected(`the schema has a $ref that is not an internal pointer (#/...): ${String(ref).slice(0, 80)}`);
      }
      if (isObj(v.properties) && Object.keys(v.properties).length > SCHEMA_LIMITS.propertiesPerObject) {
        throw new SchemaRejected(`an object in the schema has more than ${SCHEMA_LIMITS.propertiesPerObject} properties`);
      }
      for (const x of Object.values(v)) stack.push([x, depth + 1]);
    }
  }
}

/** Resolve `#/a/b` in the root with JSON-pointer unescaping; undefined when absent. @param {unknown} root @param {string} ref */
function resolve(root, ref) {
  if (ref === "#") return root;
  let cur = root;
  for (const raw of ref.slice(2).split("/")) {
    const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (Array.isArray(cur) && /^\d+$/.test(key)) cur = cur[Number(key)];
    else if (isObj(cur) && has(cur, key)) cur = cur[key];
    else return undefined;
  }
  return cur;
}

/** A JSON literal type, or unknown for anything that is not a primitive. @param {unknown} v */
function literal(v) {
  if (typeof v === "string" || typeof v === "boolean" || v === null) return JSON.stringify(v);
  if (typeof v === "number" && Number.isFinite(v)) return JSON.stringify(v);
  return "unknown";
}

/** @param {string[]} parts @param {string} op */
function join(parts, op) {
  const uniq = [...new Set(parts)].slice(0, SCHEMA_LIMITS.unionMembers);
  if (uniq.length === 0) return "unknown";
  if (uniq.length === 1) return uniq[0];
  return uniq.map((p) => (/[|&]/.test(p) ? `(${p})` : p)).join(` ${op} `);
}

/**
 * One comment line, safe inside a block comment: `*\/` broken, control characters removed, and `@ts-` and
 * `///` neutralised so no text from a server can read as a compiler directive.
 * @param {unknown} d @param {string} indent
 */
function comment(d, indent) {
  if (typeof d !== "string" || !d.trim()) return "";
  return `${indent}/** ${neutral(d).slice(0, SCHEMA_LIMITS.description)} */\n`;
}

/** @param {string} text */
export function neutral(text) {
  return text
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ")
    .replace(/\*\//g, "* /")
    .replace(/@ts-/gi, "@ ts-")
    .replace(/\/\/\//g, "/ / /");
}

/**
 * The TypeScript declarations for a schema that passes checkSchema(). Every `$ref` target becomes a named
 * type, emitted once and referenced by name, so the output grows with the schema, not with the number of
 * paths through it (third review). Targets are identified by the object a pointer resolves to, so `/0`
 * and `/00` are the same target. A reference that would make a type alias refer to itself with no object
 * or array between becomes `unknown`. Steps, output size and wall-clock time are capped.
 * @param {unknown} schema
 * @param {string} name the type name to declare (a plain identifier)
 * @param {number} deadline Date.now() value after which printing stops
 * @returns {string} `export type ...;` declarations, the named one last
 */
export function schemaToTypes(schema, name, deadline) {
  checkSchema(schema);
  /** @type {Map<object, string>} */
  const names = new Map();
  /** @type {string[]} */
  const decls = [];
  let steps = 0;
  let size = 0;
  let nesting = 0;
  const grow = (/** @type {number} */ n) => {
    size += n;
    if (size > SCHEMA_LIMITS.typesPerTool) throw new SchemaRejected(`its types are over ${SCHEMA_LIMITS.typesPerTool} chars`);
  };
  /** @param {unknown} node @param {Set<object>} aliases targets reached with no object or array between @param {string} indent @returns {string} */
  const print = (node, aliases, indent) => {
    if (++nesting > SCHEMA_LIMITS.nesting) throw new SchemaRejected(`its types nest deeper than ${SCHEMA_LIMITS.nesting}`);
    try {
      return printNode(node, aliases, indent);
    } finally {
      nesting--;
    }
  };
  /** @param {unknown} node @param {Set<object>} aliases @param {string} indent @returns {string} */
  const printNode = (node, aliases, indent) => {
    if (++steps > SCHEMA_LIMITS.steps) throw new SchemaRejected(`printing its types takes over ${SCHEMA_LIMITS.steps} steps`);
    if ((steps & 255) === 0 && Date.now() > deadline) throw new SchemaRejected("printing its types took too long");
    if (!isObj(node)) return "unknown";
    if (typeof node.$ref === "string") {
      const target = resolve(schema, node.$ref);
      if (!isObj(target) || aliases.has(target)) return "unknown";
      const known = names.get(target);
      if (known) return known;
      const n = `${name}_D${names.size + 1}`;
      names.set(target, n);
      const body = print(target, new Set([...aliases, target]), "");
      const decl = `export type ${n} = ${body};`;
      grow(decl.length);
      decls.push(decl);
      return n;
    }
    if (has(node, "const")) return literal(node.const);
    if (Array.isArray(node.enum)) return join(node.enum.map(literal), "|");
    if (Array.isArray(node.anyOf)) return join(node.anyOf.map((x) => print(x, aliases, indent)), "|");
    if (Array.isArray(node.oneOf)) return join(node.oneOf.map((x) => print(x, aliases, indent)), "|");
    if (Array.isArray(node.allOf)) return join(node.allOf.map((x) => print(x, aliases, indent)), "&");
    const types = Array.isArray(node.type) ? node.type : typeof node.type === "string" ? [node.type] : [];
    if (types.length === 0) {
      if (isObj(node.properties)) types.push("object");
      else if (has(node, "items")) types.push("array");
      else return "unknown";
    }
    return join(
      types.map((ty) => {
        if (ty === "string") return "string";
        if (ty === "number" || ty === "integer") return "number";
        if (ty === "boolean") return "boolean";
        if (ty === "null") return "null";
        if (ty === "array") {
          // an array is a boundary: a reference inside it may name the type being declared
          const item = isObj(node.items) ? print(node.items, new Set(), indent) : "unknown";
          return /[|& ]/.test(item) ? `(${item})[]` : `${item}[]`;
        }
        if (ty === "object") return objectType(node, indent);
        return "unknown";
      }),
      "|",
    );
  };
  /** An object is a boundary too. @param {Record<string, unknown>} node @param {string} indent */
  const objectType = (node, indent) => {
    const props = isObj(node.properties) ? node.properties : {};
    const required = new Set(Array.isArray(node.required) ? node.required.filter((x) => typeof x === "string") : []);
    const inner = `${indent}  `;
    const lines = Object.entries(props).map(([k, v]) => {
      const line = `${comment(isObj(v) ? v.description : undefined, inner)}${inner}${JSON.stringify(k)}${required.has(k) ? "" : "?"}: ${print(v, new Set(), inner)};`;
      grow(line.length);
      return line;
    });
    const extra = node.additionalProperties;
    if ((extra === undefined && lines.length === 0) || extra === true || isObj(extra)) lines.push(`${inner}[key: string]: unknown;`);
    return lines.length ? `{\n${lines.join("\n")}\n${indent}}` : "{}";
  };
  const main = `export type ${name} = ${print(schema, new Set(), "")};`;
  grow(main.length);
  return [...decls, main].join("\n");
}
