// Schema work for one server, in a worker thread (third review). The host gives it a wall-clock budget and
// terminates it when the budget runs out, which works even if this thread is stuck in a loop, and caps its
// heap; so a hostile schema costs at most that server's tools, never the host or the catalogue.
// In:  workerData = { tools: [{ tool, typeName, inputSchema, outputSchema }], deadline }
// Out: one message: [{ tool, decls } | { tool, why }] in the same order.
import { parentPort, workerData } from "node:worker_threads";
import { schemaToTypes } from "./schema.js";
import { verifyTypes } from "./verify-types.js";

/** @type {{ tools: Array<{ tool: string, typeName: string, inputSchema: unknown, outputSchema: unknown }>, deadline: number }} */
const { tools, deadline } = workerData;
const out = tools.map((t) => {
  try {
    const input = schemaToTypes(t.inputSchema ?? { type: "object" }, `${t.typeName}Input`, deadline);
    const output = t.outputSchema ? schemaToTypes(t.outputSchema, `${t.typeName}Output`, deadline) : "";
    const decls = output ? `${input}\n${output}` : input;
    verifyTypes(decls);
    return { tool: t.tool, decls };
  } catch (e) {
    // any failure, not only a refused schema, makes this one tool unusable
    return { tool: t.tool, why: String(/** @type {Error} */ (e)?.message ?? e).slice(0, 300) };
  }
});
parentPort?.postMessage(out);
