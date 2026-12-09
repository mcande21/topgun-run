// In-sandbox prelude. Runs inside Deno with no permissions except read and write on the scratch dir.
// The only way out is __call(): it writes one RPC line to stdout and waits for the host's reply on stdin.
// The host applies policy to every call; nothing here is trusted by the host.

const enc = new TextEncoder();
const logs: string[] = [];
const show = (a: unknown[]) => a.map((x) => (typeof x === "string" ? x : JSON.stringify(x, null, 2))).join(" ");
for (const k of ["log", "info", "warn", "error", "debug"] as const) {
  (console as unknown as Record<string, (...a: unknown[]) => void>)[k] = (...a: unknown[]) => {
    logs.push((k === "log" || k === "info" ? "" : `[${k}] `) + show(a));
  };
}

/** The §6 error fields, as the host sends them. */
export interface RunErrorFields {
  code: string;
  what: string;
  where: { program: string | null; line: number | null; column: number | null; tool: string | null };
  why: string;
  fix: string;
  retryable: boolean;
  upstreamCode?: string;
}

/** A failed or refused call. Catch it to recover; `code` is a TG-RUN code. */
export class ToolError extends Error implements RunErrorFields {
  code: string;
  what: string;
  where: RunErrorFields["where"];
  why: string;
  fix: string;
  retryable: boolean;
  upstreamCode?: string;
  /** The call the host refused or failed; the host matches it to the error it sent. */
  callId: number;
  constructor(f: RunErrorFields, callId = -1) {
    super(`${f.code} ${f.what} · ${f.where.tool ?? "-"} · ${f.where.program ?? "program:-"}: ${f.why}`);
    this.name = "ToolError";
    this.code = f.code;
    this.what = f.what;
    this.where = f.where;
    this.why = f.why;
    this.fix = f.fix;
    this.retryable = f.retryable;
    this.upstreamCode = f.upstreamCode;
    this.callId = callId;
  }
}

let nextId = 1;
let reading = false;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();

async function readReplies() {
  reading = true;
  const dec = new TextDecoder();
  let buf = "";
  for await (const chunk of Deno.stdin.readable) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const msg = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      const p = pending.get(msg.id);
      if (!p) continue;
      pending.delete(msg.id);
      if (msg.error) p.reject(new ToolError(msg.error, msg.id));
      else p.resolve(msg.value);
    }
  }
}

/** The program position that made this call, as `prog.ts:<line>:<col>` (the host maps it to program lines). */
function callSite(): string | null {
  const m = (new Error().stack ?? "").match(/prog\.ts:(\d+):(\d+)/);
  return m ? `${m[1]}:${m[2]}` : null;
}

// deno-lint-ignore no-explicit-any
export function __call(server: string, tool: string, args: unknown): Promise<any> {
  const id = nextId++;
  const site = callSite();
  const p = new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
  Deno.stdout.writeSync(enc.encode(`\u001eRPC ${JSON.stringify({ id, server, tool, args, site })}\n`));
  if (!reading) readReplies();
  return p;
}

function describe(e: unknown) {
  // the host keeps its own copy of every error it sent; only the call id goes back
  if (e instanceof ToolError) return { toolError: { callId: e.callId, code: e.code } };
  if (e instanceof Error) return { thrown: { name: e.name, message: e.message, stack: e.stack ?? "" } };
  return { thrown: { name: "Thrown", message: String(e), stack: "" } };
}

export async function __finish(main: Promise<unknown>) {
  let msg: Record<string, unknown>;
  try {
    msg = { logs, result: await main };
  } catch (e) {
    msg = { logs, ...describe(e) };
  }
  let line: string;
  try {
    line = JSON.stringify(msg);
  } catch (e) {
    line = JSON.stringify({ logs, ...describe(new TypeError(`the returned value is not JSON: ${(e as Error).message}`)) });
  }
  Deno.stdout.writeSync(enc.encode(`\u001eDONE ${line}\n`));
  Deno.exit(0);
}
