// Headless transport check. Invitations are supplied over the private control
// pipe. Only public browser modules are served on loopback.
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
let text = "";
for await (const buf of process.stdin) text += buf;
const options = JSON.parse(text);
const { modules, invite } = options;
const url = new URL(invite);
const [seat, ticket, pin] = url.hash.slice(6).split(".");
if (!options.preview) assert.equal(seat, "2");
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
    args: ["--autoplay-policy=no-user-gesture-required"],
  });
  const page = await browser.newPage();
  await page.goto(
    "http://127.0.0.1:" + url.port + (local ? "/transport.js" : "/"),
  );
  const summary = await page.evaluate(
    async ({
      endpoint,
      cert,
      token,
      size,
      player,
      preview,
      entities,
      lead,
      continuity,
    }) => {
      const { connectTransport, request, JOIN, READ, sessionCore } =
        await import(new URL("/session.js", location.origin).href);
      const { channel, openMediaStreams } = await import(
        new URL("/transport.js", location.origin).href
      );
      const socket = await connectTransport(endpoint, new Uint8Array(cert));
      try {
        const member = await request(socket, JOIN, {
          player,
          ticket: new Uint8Array(token),
        });
        if (member.player !== player) throw Error("seat mismatch");
        let datagramBytes = 0;
        void socket.transport.datagrams.readable
          .pipeTo(
            new WritableStream({
              write(data) {
                datagramBytes += data.byteLength;
              },
            }),
          )
          .catch(() => {});
        const mode = entities ? 0 : 1;
        const state = await request(socket, READ, {
          argument: mode,
          player,
          action: sessionCore().state_tag(),
        });
        if (state.subject !== mode) throw Error("wrong delivery mode");
        if (!state.seq) throw Error("missing generation");
        const pipe = channel(
          await socket.transport.createBidirectionalStream(),
        );
        if (preview) {
          const { peer: self, sound: lane } = await openMediaStreams(
            pipe,
            await socket.transport.createBidirectionalStream(),
          );
          if (self !== player || !lane) throw Error("Audio stream not bound");
          const { movieAudio, spectatorBuffer, timedStereo } = await import(
            new URL("/movie.js", location.origin).href
          );
          const ids = [0, 0];
          const report = {
            player,
            lead,
            minSlack: Infinity,
            afterGap: 0,
            maxPictureHold: 0,
            frames: 0,
            packets: 0,
            changes: 0,
            peak: 0,
            videoGap: 0,
            audioGap: 0,
          };
          const post = (op, kind, peer, grant, ...profile) => {
            const h = new Uint32Array(8);
            h.set([op, kind, peer, grant, ...profile]);
            return pipe.send(h.buffer);
          };
          const surface = new OffscreenCanvas(16, 9);
          const ctx = surface.getContext("2d", { willReadFrequently: true });
          let prior, problem, lastPicture, resumePacket;
          let receivedAudio = 0;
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
                const at = performance.now();
                if (lastPicture !== undefined)
                  report.maxPictureHold = Math.max(
                    report.maxPictureHold,
                    Math.round(at - lastPicture),
                  );
                lastPicture = at;
                report.frames++;
              } finally {
                frame.close();
              }
            },
            error: fail,
          });
          const queue = spectatorBuffer(lead);
          const clock = new AudioContext({ sampleRate: 48000 });
          const mute = clock.createGain();
          mute.gain.value = 0;
          mute.connect(clock.destination);
          await clock.resume();
          const sink = timedStereo(clock, mute, fail);
          const sound = movieAudio((pcm, deadline) => {
            if (problem) return;
            report.minSlack = Math.min(
              report.minSlack,
              Math.floor(deadline - clock.currentTime * 1000),
            );
            sink.play(pcm, deadline);
            report.packets++;
            if (resumePacket !== undefined)
              report.afterGap = Math.max(0, report.packets - resumePacket);
            for (const x of pcm)
              report.peak = Math.max(report.peak, Math.abs(x));
          }, fail);
          const timer = setInterval(() => {
            if (problem) return;
            try {
              queue.drain(
                clock.currentTime * 1000,
                (kind, { bytes, key, at }, deadline) => {
                  if (kind) sound.push(bytes, deadline, 0, false);
                  else
                    video.decode(
                      new EncodedVideoChunk({
                        type: key ? "key" : "delta",
                        timestamp: at * 1000,
                        data: bytes,
                      }),
                    );
                },
              );
            } catch (e) {
              fail(e);
            }
          }, 5);
          try {
            let audio = 0,
              held = 0;
            await post(2, 0, 1, 0, 640, 360, 30, 2);
            await post(2, 1, 1, 0, 48000, 2, 50, 160);
            async function consume(source, track) {
              let last;
              const afterGapTarget = continuity ? 100 : 0;
              while (
                report.frames < 100 ||
                report.packets < 150 ||
                report.afterGap < afterGapTarget ||
                report.changes < 10 ||
                report.peak < 0.001
              ) {
                if (problem) throw problem;
                const [op, kind, peer, grant, n, flag, hz, codec] =
                  new Uint32Array(await source.read(32));
                if (kind > 1) throw Error("unexpected replay on preview");
                if (op === 1 && !track) continue;
                if (kind !== track) throw Error("unexpected delivery stream");
                if (op === 4 && peer === 1 && grant && n) {
                  if (codec !== (kind ? 160 : 2))
                    throw Error("unexpected codec");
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
                  const data = await source.read(n);
                  const now = performance.now(),
                    key = track ? "audioGap" : "videoGap";
                  if (last)
                    report[key] = Math.max(report[key], Math.round(now - last));
                  if (kind) {
                    if (last && now - last > 1000) resumePacket = receivedAudio;
                    receivedAudio++;
                  }
                  last = now;
                  queue.admit(kind, hz, data, !!flag);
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
                } else throw Error("unexpected preview header");
              }
            }
            await Promise.all([consume(pipe, 0), consume(lane, 1)]);
            clearInterval(timer);
            queue.reset();
            // Retire both mounts before closing the connection. Each revoke
            // must follow any outstanding payloads on that track's own stream.
            async function release(source, track) {
              await post(2, track, 0, 0);
              for (;;) {
                const [op, kind, , grant, n] = new Uint32Array(
                  await source.read(32),
                );
                if (op === 1 && !track && kind < 2) continue;
                if (kind !== track || grant !== ids[track])
                  throw Error("Unexpected grant");
                if (op === 4 && !n) return;
                if (op !== 5 || !n || n > (track ? 1275 : 640 * 360 * 4))
                  throw Error("Unexpected payload during revoke");
                await source.read(n);
              }
            }
            await Promise.all([release(pipe, 0), release(lane, 1)]);
            if (problem || !Number.isFinite(report.peak))
              throw problem || Error("invalid audio");
            if (entities ? !datagramBytes : datagramBytes)
              throw Error("Unexpected entity traffic");
            return { ...report, datagramBytes };
          } finally {
            clearInterval(timer);
            queue.reset();
            sink.close();
            sound.close();
            await clock.close();
            if (video.state !== "closed") video.close();
          }
        }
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
      cert: [...Buffer.from(pin, "hex")],
      token: [...Buffer.from(ticket, "hex")],
      size: options.size,
      player: Number(seat),
      preview: options.preview,
      entities: options.entities,
      lead: options.lead,
      continuity: options.continuity,
    },
  );
  if (options.preview)
    console.log("PASS preview", browser.version(), JSON.stringify(summary));
  else {
    assert.equal(summary.total, options.size);
    console.log("PASS browser QUIC transport", browser.version(), summary);
  }
} finally {
  await browser?.close();
  if (!local) http.close();
}
