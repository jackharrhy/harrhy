// Runs from a disposable unLAB source stage to resolve its pinned unkernel.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CowDisk, createKernel, MemoryFs, ZeroBase } from "unkernel/node";

const [distroPath, inputs] = process.argv.slice(2).map((path) => resolve(path));
const imagePath = join(distroPath, "alpine.erofs");
const manifestPath = join(distroPath, "distros.json");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const alpine = manifest.distros.find((image) => image.name === "alpine");
const pinnedBase =
  "bb9bed60c5d5418dc35b23ed69112882df7a7c5ae878490fc45a82fc5c28ffab";
if (sha256(readFileSync(imagePath)) !== pinnedBase)
  throw new Error("expected pristine pinned Alpine image");
const packages = readdirSync(inputs)
  .filter((name) => name.endsWith(".apk"))
  .toSorted();
const inbox = new MemoryFs();
const out = new MemoryFs();
for (const name of [...packages, "guest.mjs"])
  inbox.writeFile("/" + name, readFileSync(join(inputs, name)));
const vm = await createKernel({
  distro: imagePath,
  disks: [new CowDisk(new ZeroBase(4 * 2 ** 30))],
  memoryMiB: 768,
  log: () => {},
  mounts: { "/mnt/in": inbox, "/mnt/out": out },
});
try {
  const { stdout, stderr, exitCode } = await vm.exec(
    "/bin/sh",
    [
      "-ec",
      `
    mkdir -p /mnt/src /mnt/work
    mount -t tmpfs -o size=512m tmpfs /mnt/work
    mount -t erofs -o ro /dev/wda /mnt/src
    cp -a /mnt/src /mnt/work/root
    root=/mnt/work/root
    mount --bind /dev "$root/dev"
    mount -t proc proc "$root/proc"
    # No indexes, no network, and no --allow-untrusted: apk verifies the staged packages.
    apk add --root "$root" --no-network --force-non-repository --no-cache --repositories-file /dev/null /mnt/in/*.apk
    mkdir -p "$root/opt/clank"
    cp /mnt/in/guest.mjs "$root/opt/clank/guest.mjs"
    chmod 644 "$root/opt/clank/guest.mjs"
    chroot "$root" node -e 'console.log(process.version, require("node:sqlite").DatabaseSync.name)'
    chroot "$root" sqlite3 --version
    umount "$root/dev" "$root/proc"
    tar -C "$root" --numeric-owner -cf /mnt/out/root.tar .
  `,
    ],
    { user: "root" },
  );
  console.log(stdout.trim());
  if (exitCode !== 0)
    throw new Error("offline image provisioning failed: " + stderr);
  const tar = join(inputs, "root.tar");
  writeFileSync(tar, out.readFile("/root.tar"));
  const target = join(inputs, "alpine.erofs");
  execFileSync(
    "mkfs.erofs",
    [
      "--tar=f",
      "-zzstd,level=9",
      "-C131072",
      "-Efragments,dedupe",
      "-Lkwroot",
      "-T0",
      "-Uclear",
      "--quiet",
      target,
      tar,
    ],
    { stdio: "inherit" },
  );
  const bytes = readFileSync(target);
  Object.assign(alpine, {
    size: bytes.length,
    sha256: sha256(bytes),
    image: "clank-alpine-node-24.22.3",
  });
  // Build input and output may be on different mounts.
  const pendingPath = imagePath + ".clank-stage";
  writeFileSync(pendingPath, bytes);
  renameSync(pendingPath, imagePath);
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  console.log(
    "Clank Alpine image " + alpine.sha256 + " (" + alpine.size + " bytes)",
  );
} finally {
  await vm.stop();
}
process.exit(0);
