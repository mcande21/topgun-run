// One list of servers per project (DESIGN §2 C4, §4, §11), seen by every workbench of the project;
// Context7 declared by default in a new home and on a new project's list; `--project` replaces `--workbench`.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cliFor, minimalPath } from "../helpers.js";
import { projectListFile } from "../../src/host/home.js";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "topgun-run-projects-")));
const cli = cliFor(home, { PATH: minimalPath(), HOME: home });
after(() => fs.rmSync(home, { recursive: true, force: true }));

test("Project list: a new home gets the Context7 declaration, and a new project's list names it", async (tt) => {
  const r = await cli(["catalog", "--project", "fresh", "--json"]);
  tt.diagnostic(JSON.stringify(r.json?.servers));
  assert.ok(fs.existsSync(path.join(home, "servers", "context7.json")));
  const list = JSON.parse(fs.readFileSync(path.join(home, "projects", "fresh", "run", "servers.json"), "utf8"));
  assert.deepEqual(list.servers, { context7: { tools: "*" } });
  // offered only once its check passes; no network is used before that
  assert.equal(r.json.servers.find((/** @type {any} */ s) => s.name === "context7").status, "check needed");
});

test("Project list: with Top Gun's layout the list is $TOPGUN_HOME/projects/<project>/run/servers.json", () => {
  const saved = process.env.TOPGUN_HOME;
  try {
    process.env.TOPGUN_HOME = "/tg";
    assert.equal(projectListFile("/tg/run", "alpha"), "/tg/projects/alpha/run/servers.json");
    assert.equal(projectListFile("/elsewhere", "alpha"), "/elsewhere/projects/alpha/run/servers.json");
    delete process.env.TOPGUN_HOME;
    assert.equal(projectListFile("/elsewhere", "alpha"), "/elsewhere/projects/alpha/run/servers.json");
  } finally {
    if (saved === undefined) delete process.env.TOPGUN_HOME;
    else process.env.TOPGUN_HOME = saved;
  }
});

test("Project list: --workbench is gone; --project is required", async () => {
  const old = await cli(["run", "--workbench", "wb"], { stdin: "return 1;" });
  const none = await cli(["run"], { stdin: "return 1;" });
  assert.equal(old.code, 2);
  assert.match(old.stderr, /unknown option --workbench/);
  assert.equal(none.code, 2);
  assert.match(none.stderr, /--project is required/);
});

test("Project list: a project name cannot leave the projects folder", async () => {
  const r = await cli(["catalog", "--project", "../x"]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /project '\.\.\/x' must match/);
});
