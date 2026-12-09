// Proof that generated types hold no code (second and third reviews): parsed with the TypeScript parser and
// refused unless every statement is a type alias or interface declaration, with no type-level import or
// typeof, no computed key, and no text that a compiler reads as a directive (`/// <...>`, `@ts-...`).
// The printer cannot emit any of these today; this check keeps a future change from opening them.
import ts from "typescript";

/** @param {string} text */
export function verifyTypes(text) {
  if (/\/\/\/\s*</.test(text)) throw new Error("generated types: a triple-slash directive");
  if (/@ts-/i.test(text)) throw new Error("generated types: a @ts- comment");
  const sf = ts.createSourceFile("types.ts", text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  if (/** @type {any} */ (sf).parseDiagnostics?.length) throw new Error("generated types: not a type declaration (they do not parse)");
  for (const st of sf.statements) {
    if (!ts.isTypeAliasDeclaration(st) && !ts.isInterfaceDeclaration(st)) throw new Error(`generated types: not a type declaration: ${ts.SyntaxKind[st.kind]}`);
  }
  /** @param {ts.Node} n */
  const walk = (n) => {
    if (ts.isImportTypeNode(n)) throw new Error("generated types: a type import");
    if (ts.isTypeQueryNode(n)) throw new Error("generated types: a type query (typeof)");
    if (ts.isComputedPropertyName(n)) throw new Error("generated types: a computed key");
    ts.forEachChild(n, walk);
  };
  walk(sf);
}
