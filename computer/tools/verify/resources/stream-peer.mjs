// A display-free browser participant. Stage beside the matching play/ and
// playwright-core/ directories. The invitation stays out of URLs and logs.
import { chromium } from "./playwright-core/index.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
const name = process.argv[2];
const url = new URL(readFileSync(name + ".invite", "utf8").trim());
const [slot, ticket, pin] = url.hash.slice(6).split(".");
const participant = Number(slot);
assert.equal(participant, name === "newport" ? 1 : 3);
assert.match(url.hostname, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/);
const server = createServer((req, res) => {
  if (req.url === "/")
    return res.end("<!doctype html><title>Stitch stream test</title>");
  if (!/^\/(session\.wasm|session\.js|transport\.js)$/.test(req.url))
    return res.writeHead(404).end();
  res.setHeader(
    "Content-Type",
    req.url.endsWith("wasm") ? "application/wasm" : "application/javascript",
  );
  res.end(readFileSync(new URL("play" + req.url, import.meta.url)));
});
server.listen(Number(url.port), "127.0.0.1");
await once(server, "listening");
let browser;
try {
  browser = await chromium.launch({
    headless: true,
    channel: process.platform === "win32" ? "msedge" : "chrome",
  });
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:" + url.port);
  page.on("console", (m) => {
    if (m.text().startsWith("stage ")) console.log(m.text());
  });
  const result = await page.evaluate(
    async ({ endpoint, player, keyBytes, ticketBytes }) => {
      const { connectTransport, request, JOIN, READ, sessionCore } =
        await import("/session.js");
      const { channel } = await import("/transport.js");
      const socket = await connectTransport(
        endpoint,
        Uint8Array.from(keyBytes),
      );
      const requireMatch = (ok, why) => {
        if (!ok) throw Error("Participant " + player + " - " + why);
      };
      try {
        const hello = await request(socket, JOIN, {
          player,
          ticket: Uint8Array.from(ticketBytes),
        });
        requireMatch(hello.player === player, "wrong participant");
        const state = await request(socket, READ, {
          player,
          action: sessionCore().state_tag(),
        });
        requireMatch(state.seq > 0, "missing generation");
        console.log("stage joined", player);
        const pipe = channel(
          await socket.transport.createBidirectionalStream(),
        );
        await pipe.send(new TextEncoder().encode("CJRM2").buffer);
        const send = (
          op,
          kind,
          peer,
          grant,
          profile = [],
          payload = new Uint8Array(),
        ) => {
          const record = new Uint8Array(32 + payload.length);
          const view = new DataView(record.buffer);
          [op, kind, peer, grant, ...profile].forEach((word, i) =>
            view.setUint32(i * 4, word, true),
          );
          record.set(payload, 32);
          return pipe.send(record.buffer);
        };
        const types = [
          [64, 48, 20, 1],
          [48000, 2, 50, 1],
        ];
        const sources = player === 1 ? [2, 3] : [1, 2];
        const inbound = [0, 0],
          outbound = [0, 0],
          received = [0, 0],
          sent = [0, 0],
          ack = [0, 0],
          verified = [0, 0],
          retired = [0, 0];
        const finished = () =>
          [0, 1].every(
            (k) =>
              received[k] >= 10 &&
              sent[k] >= 10 &&
              ack[k] >= 8 &&
              retired[k] &&
              inbound[k] &&
              inbound[k] !== retired[k],
          );
        let timer;
        const deadline = new Promise((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                Error(
                  "incomplete " +
                    JSON.stringify({
                      received,
                      sent,
                      ack,
                      retired,
                      inbound,
                      outbound,
                    }),
                ),
              ),
            30000,
          );
        });
        async function pump() {
          for (;;) {
            const v = new DataView(await pipe.read(32));
            const [op, k, peer, grant, w, h, rate, format] = Array.from(
              { length: 8 },
              (_, i) => v.getUint32(i * 4, true),
            );
            requireMatch(k < 2, "bad kind");
            if (op === 0) {
              requireMatch(peer === player, "wrong identity");
              for (const kind of [0, 1]) await send(1, kind, 0, 0, types[kind]);
            } else if (op === 1 && peer === sources[k] && w) {
              await send(2, k, peer, 0, types[k]);
            } else if (op === 3) {
              if (!w) {
                if (outbound[k] === grant) outbound[k] = 0;
                continue;
              }
              requireMatch(
                grant &&
                  format === 1 &&
                  (k
                    ? w === 48000 && h === 2 && rate === 50
                    : w === 64 && h === 48),
                "unexpected sender format",
              );
              outbound[k] = grant;
            } else if (op === 4) {
              if (!w) {
                requireMatch(inbound[k] === grant, "wrong withdrawal");
                retired[k] = grant;
                inbound[k] = 0;
                await send(2, k, sources[k], 0, types[k]);
                continue;
              }
              requireMatch(
                peer === sources[k] &&
                  grant &&
                  grant !== retired[k] &&
                  format === 1,
                "wrong source or reused grant",
              );
              inbound[k] = grant;
            } else if (op === 5) {
              requireMatch(
                grant !== 0 &&
                  grant === inbound[k] &&
                  w > 0 &&
                  w <= (k ? 3840 : 64 * 48 * 4),
                "stale or oversized data",
              );
              const data = new Uint8Array(await pipe.read(w));
              if (k) requireMatch(w === 3840, "wrong PCM size");
              if (sources[k] !== 2) {
                requireMatch(
                  data[0] === sources[k] && data[2] === k,
                  "wrong payload",
                );
                verified[k]++;
              }
              received[k]++;
              await send(6, k, 0, grant);
              if (received[k] === 4) await send(2, k, 0, 0);
            } else if (op === 6 && grant === outbound[k]) ack[k]++;
            if (finished()) return;
          }
        }
        const pending = [false, false];
        const intervals = [0, 1].map((k) =>
          setInterval(
            () => {
              const grant = outbound[k];
              if (!grant || pending[k]) return;
              pending[k] = true;
              const data = new Uint8Array(k ? 3840 : 64 * 48 * 4);
              data[0] = player;
              data[2] = k;
              data[4] = sent[k] & 255;
              send(5, k, 0, grant, [data.length], data)
                .then(
                  () => sent[k]++,
                  () => {},
                )
                .finally(() => (pending[k] = false));
            },
            k ? 40 : 125,
          ),
        );
        try {
          await Promise.race([pump(), deadline]);
        } finally {
          clearTimeout(timer);
          intervals.forEach(clearInterval);
        }
        return {
          player,
          sources,
          received,
          sent,
          ack,
          verified,
          retired,
          inbound,
        };
      } finally {
        socket.close();
      }
    },
    {
      endpoint: "https://" + url.host + "/session",
      player: participant,
      ticketBytes: Array.from(Buffer.from(ticket, "hex")),
      keyBytes: Array.from(Buffer.from(pin, "hex")),
    },
  );
  assert(result.verified.some((n) => n >= 10));
  console.log("validated", JSON.stringify(result));
  writeFileSync(name + ".json", JSON.stringify(result));
} finally {
  await browser?.close();
  server.close();
}
