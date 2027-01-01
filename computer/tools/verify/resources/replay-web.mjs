// Headless transport check. Invitations are supplied over the private control
// pipe. Only public browser modules are served on loopback.
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
let text = "";
for await (const buf of process.stdin) text += buf;
const { modules, invite, size, preview } = JSON.parse(text);
const url = new URL(invite);
const [seat, ticket, pin] = url.hash.slice(6).split(".");
if (!preview) assert.equal(seat, "2");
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
// The native authority already serves its matching build on loopback.
const local = url.hostname === "127.0.0.1";
if (!local) {
  http.listen(Number(url.port), "127.0.0.1");
  await once(http, "listening");
}
let browser;
try {
  browser = await chromium.launch({
    channel: process.platform === "win32" ? "msedge" : "chrome",
    headless: true,
  });
  const page = await browser.newPage();
  await page.goto(
    "http://127.0.0.1:" + url.port + (local ? "/transport.js" : "/"),
  );
  const summary = await page.evaluate(
    async ({ endpoint, key, token, size, player, preview }) => {
      const { connectTransport, request, JOIN, READ, sessionCore } =
        await import("/session.js");
      const { channel } = await import("/transport.js");
      const socket = await connectTransport(endpoint, new Uint8Array(key));
      try {
        const member = await request(socket, JOIN, {
          player,
          ticket: new Uint8Array(token),
        });
        if (member.player !== player) throw Error("seat mismatch");
        const state = await request(socket, READ, {
          player,
          action: sessionCore().state_tag(),
        });
        if (!state.seq) throw Error("missing generation");
        const pipe = channel(
          await socket.transport.createBidirectionalStream(),
        );
        await pipe.send(new TextEncoder().encode("CJRM2").buffer);
        if (preview) {
          const { movieAudio } = await import("/movie.js");
          const ids = [0, 0];
          const report = { player, frames: 0, packets: 0, changes: 0, peak: 0 };
          const post = (op, kind, peer, grant, ...profile) => {
            const h = new Uint32Array(8);
            h.set([op, kind, peer, grant, ...profile]);
            return pipe.send(h.buffer);
          };
          const surface = new OffscreenCanvas(16, 9);
          const ctx = surface.getContext("2d", { willReadFrequently: true });
          let prior, problem;
          const fail = (e) => {
            problem = e;
          };
          const video = new VideoDecoder({
            output(frame) {
              try {
                ctx.drawImage(frame, 0, 0, 16, 9);
                const sample = ctx.getImageData(0, 0, 16, 9).data;
                if (prior && sample.some((x, i) => Math.abs(x - prior[i]) > 8))
                  report.changes++;
                prior = sample;
                report.frames++;
              } finally {
                frame.close();
              }
            },
            error: fail,
          });
          const sound = movieAudio((pcm) => {
            report.packets++;
            for (const x of pcm)
              report.peak = Math.max(report.peak, Math.abs(x));
          }, fail);
          try {
            let serial = 0,
              audio = 0,
              held = 0;
            while (
              report.frames < 100 ||
              report.packets < 150 ||
              report.changes < 10 ||
              report.peak < 0.001
            ) {
              if (problem) throw problem;
              const [op, kind, peer, grant, n, flag, hz, codec] =
                new Uint32Array(await pipe.read(32));
              if (kind > 1) throw Error("unexpected replay on preview");
              if (op === 0) {
                await post(2, 0, 1, 0, 640, 360, 30, 2);
                await post(2, 1, 1, 0, 48000, 2, 50, 32);
              } else if (op === 4 && peer === 1 && grant && n) {
                if (codec !== (kind ? 32 : 2)) throw Error("unexpected codec");
                ids[kind] = grant;
                if (!kind) {
                  if (n > 640 || flag > 360 || hz > 30)
                    throw Error("oversized mount");
                  video.configure({
                    codec: "vp8",
                    codedWidth: n,
                    codedHeight: flag,
                  });
                }
              } else if (op === 5 && grant && grant === ids[kind]) {
                if (!n || n > (kind ? 1275 : 640 * 360 * 4))
                  throw Error("bad media length");
                const data = await pipe.read(n);
                if (kind) sound.push(data, 0, 0, !!flag);
                else {
                  video.decode(
                    new EncodedVideoChunk({
                      type: flag || serial === 0 ? "key" : "delta",
                      timestamp: serial++ * 33333,
                      data,
                    }),
                  );
                }
                // Keep acknowledging pictures while this viewer withholds
                // seven audio credits. The publisher must defer only its video.
                if (
                  kind &&
                  preview === "slow-audio" &&
                  ++audio >= 30 &&
                  audio < 37
                ) {
                  held++;
                  continue;
                }
                if (kind && held) {
                  await new Promise((resolve) => setTimeout(resolve, 55));
                  for (; held; held--) await post(6, kind, 0, grant);
                }
                await post(6, kind, 0, grant);
              } else if (op !== 1) throw Error("unexpected preview header");
            }
            if (problem || !Number.isFinite(report.peak))
              throw problem || Error("invalid audio");
            return report;
          } finally {
            sound.close();
            if (video.state !== "closed") video.close();
          }
        }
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
      player: Number(seat),
      preview,
    },
  );
  if (preview)
    console.log("PASS preview", browser.version(), JSON.stringify(summary));
  else {
    assert.equal(summary.total, size);
    console.log("PASS browser QUIC transport", browser.version(), summary);
  }
} finally {
  await browser?.close();
  if (!local) http.close();
}
