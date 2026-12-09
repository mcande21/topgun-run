// A watchdog for the host's own event loop (third review). Anything that blocks the main thread (a
// backtracking regular expression in a dependency, a pathological input) also stops every timer the host
// would use to recover. This worker thread runs on its own: the main thread bumps a shared counter every
// 250 ms, and if the counter stops moving for `stallMs`, the worker SIGKILLs the whole process. A run's Deno
// child then dies through its supervisor, which sees the host gone. Nothing in the host waits synchronously
// for long (deno check and port calls are asynchronous), so a healthy host never trips it.
import { Worker } from "node:worker_threads";

const BEAT_MS = 250;

const WATCHER = `
const { workerData } = require("node:worker_threads");
const beats = new Int32Array(workerData.shared);
let last = Atomics.load(beats, 0);
let since = Date.now();
setInterval(() => {
  const now = Atomics.load(beats, 0);
  if (now !== last) { last = now; since = Date.now(); }
  else if (Date.now() - since > workerData.stallMs) process.kill(process.pid, "SIGKILL");
}, ${BEAT_MS});
`;

/** @param {number} stallMs how long the main thread may stop before the process is killed */
export function startWatchdog(stallMs) {
  const shared = new SharedArrayBuffer(4);
  const beats = new Int32Array(shared);
  const beat = setInterval(() => Atomics.add(beats, 0, 1), BEAT_MS);
  beat.unref();
  const worker = new Worker(WATCHER, { eval: true, workerData: { shared, stallMs }, execArgv: [] });
  worker.unref();
}
