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

export type MediaPipe = Pick<
  WebTransportBidirectionalStream,
  "readable" | "writable"
>;
export function channel(stream: MediaPipe) {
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
