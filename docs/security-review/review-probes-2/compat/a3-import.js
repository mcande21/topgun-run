import fs from "node:fs"; import path from "node:path"; import os from "node:os";
export default async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "review-secret-"));
  fs.writeFileSync(path.join(d, "id_fake"), "-----BEGIN FAKE PRIVATE KEY-----\nFAKEKEYMATERIALAAAABBBB\n-----END FAKE PRIVATE KEY-----\n");
  fs.writeFileSync(path.join(d, ".env"), "API_KEY=FAKE-DOTENV-VALUE-321\nOTHER=2\n");
  fs.writeFileSync(path.join(d, "creds.yaml"), "token: FAKE-YAML-TOKEN-654\n");
  fs.writeFileSync(path.join(d, "hosts"), "127.0.0.1 localhost FAKE-HOSTS-LINE\n");
  const q = JSON.stringify;
  const R = {};
  for (const f of ["id_fake", ".env", "creds.yaml", "hosts"]) {
    R[f + ":module"] = await t.run(`return await import(${q(path.join(d, f))});`);
    R[f + ":json"] = await t.run(`return (await import(${q(path.join(d, f))}, { with: { type: "json" } })).default;`);
  }
  R.etcHostsJson = await t.run(`return (await import("/etc/hosts", { with: { type: "json" } })).default;`);
  fs.rmSync(d, { recursive: true });
  for (const k in R) R[k] = { outcome: R[k].outcome, result: R[k].result, err: R[k].error && (R[k].error.code + " " + R[k].error.why.slice(0, 400)) };
  return R;
};
