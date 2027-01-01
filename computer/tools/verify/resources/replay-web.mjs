// Headless transport check. Invitations are supplied over the private control
// pipe. Only the three public browser modules are served on loopback.
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
let text = "";
for await (const buf of process.stdin) text += buf;
const { modules, invite, size } = JSON.parse(text);
const url = new URL(invite);
const [seat, ticket, pin] = url.hash.slice(6).split(".");
assert.equal(seat, "2");
const http = createServer((req, res) => {
  if (req.url === "/")
    return res.end("<!doctype html><title>Replay check</title>");
  const file = req.url.slice(1);
  if (!Object.hasOwn(modules, file)) return res.writeHead(404).end();
  res.setHeader(
    "Content-Type",
    file.endsWith("wasm") ? "application/wasm" : "application/javascript",
  );
  res.end(Buffer.from(modules[file], "base64"));
});
http.listen(Number(url.port), "127.0.0.1");
await once(http, "listening");
let browser;
try {
  browser = await chromium.launch({
    channel: process.platform === "win32" ? "msedge" : "chrome",
    headless: true,
  });
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:" + url.port);
  const summary = await page.evaluate(
    async ({ endpoint, key, token, size }) => {
      const { connectTransport, request, JOIN, READ, sessionCore } =
        await import("/session.js");
      const { channel } = await import("/transport.js");
      const socket = await connectTransport(endpoint, new Uint8Array(key));
      try {
        const member = await request(socket, JOIN, {
          player: 2,
          ticket: new Uint8Array(token),
        });
        if (member.player !== 2) throw Error("seat mismatch");
        const state = await request(socket, READ, {
          player: 2,
          action: sessionCore().state_tag(),
        });
        if (!state.seq) throw Error("missing generation");
        const pipe = channel(
          await socket.transport.createBidirectionalStream(),
        );
        await pipe.send(new TextEncoder().encode("CJRM2").buffer);
        const send = (op, peer, grant, ...extra) => {
          const h = new Uint32Array(8);
          h.set([op, 2, peer, grant, ...extra]);
          return pipe.send(h.buffer);
        };
        let id,
          block = 0,
          total = 0;
        while (true) {
          const [op, kind, peer, grant, n, seq] = new Uint32Array(
            await pipe.read(32),
          );
          if (op === 0) await send(2, 1, 0, 32768, 0, 1, 64);
          else if (op === 4 && kind === 2 && peer === 1 && n === 32768)
            id = grant;
          else if (
            op === 5 &&
            kind === 2 &&
            id &&
            grant === id &&
            seq === block &&
            n > 0 &&
            n <= 32769
          ) {
            const payload = new Uint8Array(await pipe.read(n));
            for (const value of payload.subarray(1)) {
              if (value !== total++ % 241 || total > size)
                throw Error("bad replay byte");
            }
            block++;
            await send(6, 0, id);
            if (payload[0] === 1) {
              await new Promise((r) => setTimeout(r, 300));
              return { block, total };
            }
          } else if (op !== 1) throw Error("unexpected header");
        }
      } finally {
        socket.close();
      }
    },
    {
      endpoint: "https://" + url.host + "/session",
      key: [...Buffer.from(pin, "hex")],
      token: [...Buffer.from(ticket, "hex")],
      size,
    },
  );
  assert.equal(summary.total, size);
  console.log("PASS browser QUIC transport", browser.version(), summary);
} finally {
  await browser?.close();
  http.close();
}
