import { spawn, execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { rmSync } from "node:fs";
import { once } from "node:events";

const binary = resolve(
  "target/quic/channel-" +
    process.pid +
    (process.platform === "win32" ? ".exe" : ""),
);
let built = false;

// Keep test credentials out of process arguments. Only the certificate
// fingerprint is public. Session.ts sends the ticket in the first record.
export async function channel(file, url, path = "/session") {
  if (!built) {
    const ssl =
      process.env.OPENSSL_ROOT ||
      (process.platform === "darwin" ? "/opt/homebrew/opt/openssl" : "");
    execFileSync(
      process.env.COMPUTER_ODIN || "odin",
      [
        "build",
        "tools/verify/network/channel",
        "-vet",
        "-strict-style",
        "-out:" + binary,
        ...(ssl
          ? [
              "-extra-linker-flags:" +
                (process.platform === "win32"
                  ? '/LIBPATH:"' +
                    ssl +
                    '/lib" /NODEFAULTLIB:libcmt.lib msvcrt.lib ucrt.lib vcruntime.lib user32.lib'
                  : (process.platform === "darwin"
                      ? "-fuse-ld=/usr/bin/ld "
                      : "") +
                    '-L"' +
                    ssl +
                    '/lib"'),
            ]
          : []),
      ],
      { stdio: "inherit" },
    );
    process.once("exit", () => rmSync(binary, { force: true }));
    built = true;
  }
  const child = spawn(
    binary,
    [
      url.port,
      resolve(dirname(file), "room.crt"),
      url.hash.split(".")[2],
      path,
    ],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  const done = once(child, "exit");
  const input = child.stdout[Symbol.asyncIterator]();
  let rest = Buffer.alloc(0);
  async function receive(n) {
    const out = new Uint8Array(n);
    for (let at = 0; at < n;) {
      if (!rest.length) {
        const chunk = await input.next();
        if (chunk.done) throw Error("native WebTransport pipe ended");
        rest = chunk.value;
      }
      const count = Math.min(n - at, rest.length);
      out.set(rest.subarray(0, count), at);
      rest = rest.subarray(count);
      at += count;
    }
    return out.buffer;
  }
  await receive(1);
  return {
    async send(packet) {
      if (!packet.byteLength) return;
      const length = Buffer.alloc(4);
      length.writeInt32LE(-packet.byteLength);
      child.stdin.write(Buffer.concat([length, new Uint8Array(packet)]));
    },
    read(size) {
      if (!size) return new ArrayBuffer(0);
      const length = Buffer.alloc(4);
      length.writeInt32LE(size);
      child.stdin.write(length);
      return receive(size);
    },
    close() {
      child.stdin.end();
      return done;
    },
  };
}
