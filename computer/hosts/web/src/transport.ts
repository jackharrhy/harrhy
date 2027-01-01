import type { Bytes } from "./protocol.ts";
// WebTransport streams are byte streams. A read can finish partway through
// one packet, or contain the tail of an attachment and several more replies.
export async function connectTransport(
  url: string,
  pin?: Bytes,
  timeoutMs = 5000,
) {
  const transport = new WebTransport(url, {
    requireUnreliable: true,
    serverCertificateHashes: pin
      ? [{ algorithm: "sha-256", value: pin }]
      : undefined,
  });
  transport.closed.catch(() => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            Error("WebTransport connection timed out. Check UDP connectivity."),
          ),
        timeoutMs,
      );
    });
    await Promise.race([transport.ready, timeout]);
    const stream = await Promise.race([
      transport.createBidirectionalStream(),
      timeout,
    ]);
    return {
      ...channel(stream),
      transport,
      close() {
        transport.close();
      },
    };
  } catch (error) {
    transport.close();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

type Lane = Pick<WebTransportBidirectionalStream, "readable" | "writable">;
export type MediaPipe = Lane & { audio?: Lane };
export function channel(stream: Lane) {
  const reader = stream.readable.getReader(),
    writer = stream.writable.getWriter();
  let pending: Uint8Array = new Uint8Array();
  return {
    send(data: ArrayBuffer) {
      return writer.write(new Uint8Array(data));
    },
    async read(length: number) {
      const out = new Uint8Array(length);
      for (let at = 0; at < length;) {
        if (!pending.length) {
          const chunk = await reader.read();
          if (chunk.done)
            throw Error("WebTransport stream ended during a record");
          pending = chunk.value;
          continue;
        }
        const n = Math.min(pending.length, length - at);
        out.set(pending.subarray(0, n), at);
        at += n;
        pending = pending.subarray(n);
      }
      return out.buffer;
    },
    finish() {
      return writer.close();
    },
    close() {
      void writer.close().catch(() => {});
      void reader.cancel().catch(() => {});
    },
  };
}

// Negotiate after the main HELLO so independent streams cannot race for
// the control role. No grant can be requested until this exchange finishes.
export async function openMediaStreams(
  control: ReturnType<typeof channel>,
  audio?: Lane,
) {
  await control.send(new TextEncoder().encode("CJRM2").buffer);
  const hello = new DataView(await control.read(32));
  const peer = hello.getUint32(8, true);
  if (hello.getUint32(0, true) !== 0 || hello.getUint32(4, true) !== 0 || !peer)
    throw Error("Missing room identity");
  if (!audio || !(hello.getUint32(28, true) & 1)) return { peer };
  const sound = channel(audio);
  try {
    await sound.send(new TextEncoder().encode("CJRA2").buffer);
    const reply = new DataView(await sound.read(32));
    if (
      reply.getUint32(0, true) !== 0 ||
      reply.getUint32(4, true) !== 1 ||
      reply.getUint32(8, true) !== peer
    )
      throw Error("Invalid audio stream identity");
    return { peer, sound };
  } catch (error) {
    sound.close();
    throw error;
  }
}
