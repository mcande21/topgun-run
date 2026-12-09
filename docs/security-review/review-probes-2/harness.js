// Review-2 harness: a temp home with the test stubs (test/helpers.js setup), then one attack module.
// usage (from this folder): node harness.js <module.js>   (module default-exports async (t) => results)
import { setup } from "../../../test/helpers.js";
const t = await setup();
try {
  const mod = await import(new URL(process.argv[2], `file://${process.cwd()}/`).href);
  console.log(JSON.stringify(await mod.default(t), null, 1));
} finally {
  await t.close();
}
