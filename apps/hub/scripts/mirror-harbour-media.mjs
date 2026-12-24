import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getPlatformProxy } from "wrangler";

function findHarbourSqlite() {
  const doDir = resolve(
    process.cwd(),
    ".wrangler/state/v3/do/harrhy-hub-HarbourOrbObject",
  );
  if (existsSync(doDir)) {
    const files = readdirSync(doDir).filter(
      (f) => f.endsWith(".sqlite") && f !== "metadata.sqlite",
    );
    if (files[0]) return join(doDir, files[0]);
  }
  throw new Error("Could not find HarbourOrbObject .sqlite in .wrangler/state");
}

const dbPath = process.argv[2] || findHarbourSqlite();
const db = new DatabaseSync(dbPath);

const urls = new Set();
for (const q of [
  "SELECT entity_logo_r2_key AS u FROM entities WHERE entity_logo_r2_key LIKE 'http%'",
  "SELECT cover_r2_key AS u FROM events WHERE cover_r2_key LIKE 'http%'",
  "SELECT icon_r2_key AS u FROM events WHERE icon_r2_key LIKE 'http%'",
  "SELECT cover_r2_key AS u FROM news_items WHERE cover_r2_key LIKE 'http%'",
]) {
  for (const row of db.prepare(q).all()) {
    if (row.u) urls.add(String(row.u));
  }
}
console.log(`Found ${urls.size} unique external image URLs to mirror`);

const proxy = await getPlatformProxy({
  persist: { path: ".wrangler/state/v3" },
});
const bucket = proxy.env.MEDIA_BUCKET;

const list = [...urls];
const mapped = new Map();
let ok = 0;
let skipped = 0;
let failed = 0;
const failedUrls = [];

async function worker(queue) {
  while (queue.length > 0) {
    const url = queue.pop();
    const parsed = new URL(url);
    const filename = parsed.pathname.split("/").pop();
    if (!filename) continue;
    const r2Key = `harbour/images/${filename}`;
    const localUrl = `/media/images/${filename}`;
    try {
      const existing = await bucket.head(r2Key);
      if (existing) {
        skipped += 1;
      } else {
        const res = await fetch(url, {
          headers: { "User-Agent": "harrhy-media-mirror" },
        });
        if (!res.ok) {
          failed += 1;
          failedUrls.push(`${res.status} ${url}`);
          continue;
        }
        const buf = await res.arrayBuffer();
        const contentType =
          res.headers.get("content-type") ||
          (filename.endsWith(".webp")
            ? "image/webp"
            : filename.endsWith(".png")
              ? "image/png"
              : filename.endsWith(".svg")
                ? "image/svg+xml"
                : "image/jpeg");
        await bucket.put(r2Key, buf, { httpMetadata: { contentType } });
      }
      mapped.set(url, localUrl);
      ok += 1;
    } catch (err) {
      failed += 1;
      failedUrls.push(`ERR ${url}: ${err?.message ?? err}`);
    }
  }
}

const queue = [...list];
await Promise.all(Array.from({ length: 16 }, () => worker(queue)));

const updEntity = db.prepare(
  "UPDATE entities SET entity_logo_r2_key = ? WHERE entity_logo_r2_key = ?",
);
const updEvCover = db.prepare(
  "UPDATE events SET cover_r2_key = ? WHERE cover_r2_key = ?",
);
const updEvIcon = db.prepare(
  "UPDATE events SET icon_r2_key = ? WHERE icon_r2_key = ?",
);
const updNews = db.prepare(
  "UPDATE news_items SET cover_r2_key = ? WHERE cover_r2_key = ?",
);

for (const [oldUrl, newUrl] of mapped) {
  updEntity.run(newUrl, oldUrl);
  updEvCover.run(newUrl, oldUrl);
  updEvIcon.run(newUrl, oldUrl);
  updNews.run(newUrl, oldUrl);
}

await proxy.dispose();
db.close();
console.log(
  `Mirrored: ${ok}/${list.length} (already present: ${skipped}) | Failed: ${failed}`,
);
if (failedUrls.length) {
  console.log("Failed samples:", failedUrls.slice(0, 10));
}
