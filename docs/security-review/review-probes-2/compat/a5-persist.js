import fs from "node:fs"; import path from "node:path";
export default async (t) => {
  const R = {};
  R.write = await t.run(`localStorage.setItem("mark", "from-run-A"); const c = await caches.open("x"); await c.put("http://a/", new Response("cached-from-A")); return "w";`, { scope: "p1" });
  R.readSameScope = await t.run(`const c = await caches.open("x"); const m = await c.match("http://a/"); return { ls: localStorage.getItem("mark"), cache: m ? await m.text() : null };`, { scope: "p1" });
  R.readOtherScope = await t.run(`const c = await caches.open("x"); const m = await c.match("http://a/"); return { ls: localStorage.getItem("mark"), cache: m ? await m.text() : null };`, { scope: "p2" });
  const walk = (d) => fs.readdirSync(d, { recursive: true }).map(String);
  R.denoDirFiles = walk(path.join(t.home, "deno")).filter((f) => !f.startsWith("gen/") && !f.includes("npm")).slice(0, 40);
  R.tmpLeft = fs.readdirSync(path.join(t.home, "tmp"));
  // hard link made by the program bricks the scope
  R.link = await t.run(`await Deno.writeTextFile(scratch + "/a.txt", "a"); await Deno.link(scratch + "/a.txt", scratch + "/b.txt"); return "linked";`, { scope: "p3" });
  R.after = await t.run(`return "next run";`, { scope: "p3" });
  for (const k of ["write", "readSameScope", "readOtherScope", "link", "after"]) R[k] = { outcome: R[k].outcome, result: R[k].result, err: R[k].error && R[k].error.code + " " + R[k].error.why.slice(0, 300) };
  return R;
};
