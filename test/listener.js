// A local TCP listener that counts every connection: proof that a blocked probe sent nothing.
import net from "node:net";

export async function startListener() {
  let hits = 0;
  const sockets = new Set();
  const srv = net.createServer((s) => {
    hits++;
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
    s.end("HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok");
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", () => r(undefined)));
  const port = /** @type {net.AddressInfo} */ (srv.address()).port;
  return {
    host: "127.0.0.1",
    port,
    url: `http://127.0.0.1:${port}/`,
    hits: () => hits,
    close: () => new Promise((r) => {
      for (const s of sockets) /** @type {net.Socket} */ (s).destroy();
      srv.close(() => r(undefined));
    }),
  };
}
