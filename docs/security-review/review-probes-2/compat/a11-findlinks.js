export default async (t) => {
  const a = await t.run(`let n = 0; for (let d = 0; d < 200; d++) { await Deno.mkdir(scratch + "/d" + d); for (let i = 0; i < 1000; i++) { Deno.writeFileSync(scratch + "/d" + d + "/f" + i, new Uint8Array(0)); n++; } } return n;`, { scope: "many", timeout: 120000 });
  const t0 = Date.now();
  const b = await t.run(`return "next";`, { scope: "many" });
  const slow = Date.now() - t0;
  const t1 = Date.now();
  await t.run(`return "baseline";`, { scope: "fresh" });
  return { made: a.result ?? a.error?.why, nextRunMs: slow, baselineMs: Date.now() - t1, next: b.outcome };
};
