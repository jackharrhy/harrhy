/**
 * Loads Where the Plow position archives into local R2, so `pnpm dev` replays
 * real days. One-off: run it after pulling a production snapshot.
 *
 * The archives come from the where-the-plow repo, which can read production:
 *   uv run python cli.py db-pull          # copies prod's DuckDB over SSH (briefly stops prod)
 *   uv run python cli.py db-use-prod
 *   uv run python cli.py export-archives  # writes data/harrhy-archives/plow/positions/<source>/<day>.ndjson.gz
 *
 * Then here:
 *   pnpm --filter @harrhy/hub seed:plow --from ../where-the-plow/data/harrhy-archives
 *     [--persist-to .wrangler/state]   # match `wrangler dev --persist-to`, if you use it
 *     [--overwrite]                    # replace days already in local R2
 *
 * Keys are the ones `PlowSourceOrb` archives to, so replay and coverage read
 * them like any day older than the hot window. Live positions still come from polling.
 */
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getPlatformProxy } from "wrangler";

const KEY = /^plow\/positions\/[a-z0-9_]+\/\d{4}-\d{2}-\d{2}\.ndjson\.gz$/;
const hub = fileURLToPath(new URL("..", import.meta.url));

function args() {
  const argv = process.argv.slice(2);
  const value = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const from = value("--from");
  if (!from) {
    console.error(
      "Usage: seed-plow-archives --from <where-the-plow>/data/harrhy-archives [--persist-to dir] [--overwrite]",
    );
    process.exit(1);
  }
  return {
    from: resolve(from),
    persistTo: resolve(hub, value("--persist-to") ?? ".wrangler/state"),
    overwrite: argv.includes("--overwrite"),
  };
}

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else yield path;
  }
}

const { from, persistTo, overwrite } = args();
// Only the bucket binding: the full config would start (and warn about) every Durable Object.
const bucketName =
  /"binding":\s*"PLOW_BUCKET",\s*"bucket_name":\s*"([^"]+)"/.exec(
    readFileSync(join(hub, "wrangler.jsonc"), "utf8"),
  )?.[1];
if (!bucketName) throw new Error("PLOW_BUCKET not found in wrangler.jsonc");
const scratch = mkdtempSync(join(tmpdir(), "seed-plow-"));
const configPath = join(scratch, "wrangler.json");
writeFileSync(
  configPath,
  JSON.stringify({
    name: "seed-plow",
    compatibility_date: "2026-01-01",
    r2_buckets: [{ binding: "PLOW_BUCKET", bucket_name: bucketName }],
  }),
);
const proxy = await getPlatformProxy<{ PLOW_BUCKET: R2Bucket }>({
  configPath,
  // wrangler dev keeps bindings under <persist-to>/v3.
  persist: { path: join(persistTo, "v3") },
});
try {
  let put = 0;
  let skipped = 0;
  let bytes = 0;
  for (const path of files(from)) {
    const key = relative(from, path).split("\\").join("/");
    if (!KEY.test(key)) continue;
    if (!overwrite && (await proxy.env.PLOW_BUCKET.head(key))) {
      skipped++;
      continue;
    }
    const body = readFileSync(path);
    await proxy.env.PLOW_BUCKET.put(key, body, {
      httpMetadata: { contentType: "application/x-ndjson" },
    });
    put++;
    bytes += body.length;
  }
  console.log(
    `seed: ${put} day(s) loaded (${(bytes / 1e6).toFixed(1)} MB), ${skipped} already there, into ${persistTo}`,
  );
  if (put + skipped === 0)
    console.log(
      `seed: no plow/positions/<source>/<day>.ndjson.gz files under ${from}`,
    );
} finally {
  await proxy.dispose();
  rmSync(scratch, { recursive: true, force: true });
}
