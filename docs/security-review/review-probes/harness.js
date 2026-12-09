// Review harness: a temp home with the test stubs, then each attack through the real CLI.
// usage: node harness.js <attacks-module.js>   (module default-exports async (t) => results)
import { setup } from "../../../test/helpers.js";
const t = await setup();
try {
  const mod = await import(new URL(process.argv[2], `file://${process.cwd()}/`).href);
  const out = await mod.default(t);
  console.log(JSON.stringify(out, null, 1));
} finally {
  await t.close();
}
