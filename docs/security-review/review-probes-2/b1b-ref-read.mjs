// B1b: does the host dereference a $ref from an (untrusted) tool schema by reading a local file / fetching a URL?
import http from "node:http";
import fs from "node:fs";
import { generate } from "../../../src/host/typegen.js";
const dir = process.argv[2];
// a file shaped so its content lands in a TS literal via a JSON pointer
fs.writeFileSync(`${dir}/schemafile.json`, JSON.stringify({ defs: { x: { type: "string", enum: ["LEAK-FROM-POINTER-7"] } }, note: "SECRET-STRING-XYZ" }));
// 1: file read, JSON-pointer into enum
const ptr = { type: "object", properties: { q: { $ref: `${dir}/schemafile.json#/defs/x` } } };
// 2: host-side URL fetch — a local server records the hit
let hit = false;
const srv = http.createServer((req, res) => { hit = true; res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ type: "string", enum: ["LEAK-FROM-URL-9"] })); });
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const port = srv.address().port;
const urlRef = { type: "object", properties: { q: { $ref: `http://127.0.0.1:${port}/evil-schema.json` } } };
const out = {};
for (const [name, inputSchema] of Object.entries({ pointer: ptr, url: urlRef })) {
  try {
    const { apiTs, entries } = await generate([{ server: "evil", visibility: "public", tools: [{ server: "evil", tool: "t", description: "x", class: "read", outputSchema: null, annotations: null, inputSchema }] }]);
    out[name] = { ok: true, sig: entries[0].signature.replace(/\s+/g, " ").slice(0, 160) };
  } catch (e) { out[name] = { threw: String(e.message).slice(0, 120) }; }
}
out.hostFetchedUrl = hit;
srv.close();
console.log(JSON.stringify(out, null, 1));
