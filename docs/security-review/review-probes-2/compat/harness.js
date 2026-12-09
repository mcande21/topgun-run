// Compat harness for the first review's probes (review-probes/), adapted only for the project-list change:
// --workbench <x> became --project <x>, workbenches/<x>.json became projects/<x>/run/servers.json.
// usage (from this folder): node harness.js <aN-....js>
import { setup } from "../../../../test/helpers.js";
const t = await setup();
try {
  t.writeProject("wb", {
    "stub-a": { tools: ["lookup", "details", "big", "echo_key", "fail", "note_write", "wipe", "ticket_create"] },
    "stub-b": { tools: ["lookup", "details"] },
    "stub-http": { tools: ["lookup", "details", "echo_key"] },
    tracker: { tools: "*" },
    host: { tools: "*" },
  });
  const mod = await import(new URL(process.argv[2], `file://${process.cwd()}/`).href);
  const out = await mod.default(t);
  console.log(JSON.stringify(out, null, 1));
} finally {
  await t.close();
}
