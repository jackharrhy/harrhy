import assert from "node:assert/strict";
import test from "node:test";
import {
  escapeHtml,
  formatBytes,
  formatCompactAge,
  formatDuration,
  formatIsoShort,
  formatRelativeAge,
  formatRelativeTime,
  parseHttpUrl,
  sanitizeHttpUrl,
  slugify,
  uid,
} from "../src/std.ts";

test("formatBytes formats B, KB, MB, and GB boundaries cleanly", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(512.4), "512 B");
  assert.equal(formatBytes(65_536), "64.0 KB");
  assert.equal(formatBytes(5 * 1024 * 1024), "5.0 MB");
  assert.equal(formatBytes(2.5 * 1024 * 1024 * 1024), "2.50 GB");
  assert.equal(formatBytes(Number.NaN), "NaN B");
});

test("slugify normalizes ASCII and accented text", () => {
  assert.equal(slugify("  CoLab Software! "), "colab-software");
  assert.equal(slugify("Yellows & Oranges"), "yellows-oranges");
  assert.equal(slugify("Café — Crème Brûlée"), "cafe-creme-brulee");
  assert.equal(slugify("---"), "");
});

test("formatDuration, formatIsoShort, formatRelativeAge, formatCompactAge, and formatRelativeTime", () => {
  assert.equal(formatDuration(null), "-");
  assert.equal(formatDuration(-5), "-");
  assert.equal(formatDuration(4.256), "4.26ms");
  assert.equal(formatDuration(18.44), "18.4ms");
  assert.equal(formatDuration(1250), "1.25s");
  assert.equal(formatDuration(30_000), "30s");
  assert.equal(formatDuration(15 * 60_000), "15m");
  assert.equal(formatDuration(3_600_000), "1h");
  assert.equal(formatDuration(95 * 60_000), "1h 35m");

  const now = Date.UTC(2026, 11, 26, 12, 0, 0);
  assert.equal(formatIsoShort(now), "2026-12-26 12:00:00.000");

  assert.equal(formatRelativeAge(null, now), null);
  assert.equal(formatRelativeAge(now - 3_600_000, now), "today");
  assert.equal(formatRelativeAge(now - 86_400_000, now), "1 day ago");
  assert.equal(formatRelativeAge(now - 10 * 86_400_000, now), "10 days ago");
  assert.equal(formatRelativeAge(now - 62 * 86_400_000, now), "2 months ago");
  assert.equal(formatRelativeAge(now - 800 * 86_400_000, now), "2 years ago");

  assert.equal(formatCompactAge(null, now), null);
  assert.equal(formatCompactAge(now - 1000, now), "1d");
  assert.equal(formatCompactAge(now - 62 * 86_400_000, now), "2mo");
  assert.equal(formatCompactAge(now - 800 * 86_400_000, now), "2y");

  assert.equal(formatRelativeTime(null, now), null);
  assert.equal(formatRelativeTime(now + 5 * 60_000, now), "in 5m");
  assert.equal(formatRelativeTime(now - 25_000, now), "25s ago");
  assert.equal(formatRelativeTime(now - 10 * 60_000, now), "10m ago");
  assert.equal(formatRelativeTime(now - 3 * 3_600_000, now), "3h ago");
  assert.equal(formatRelativeTime(now - 4 * 86_400_000, now), "4d ago");
});

test("uid generates unique prefixed identifiers", () => {
  const a = uid("node");
  const b = uid("node");
  assert.match(a, /^node-[a-z0-9]+-[a-z0-9]+$/);
  assert.notEqual(a, b);
});

test("escapeHtml escapes HTML tags and attribute quotes", () => {
  assert.equal(
    escapeHtml(`<a href="x" title='y'>Tom & Jerry</a>`),
    "&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;Tom &amp; Jerry&lt;/a&gt;",
  );
});

test("parseHttpUrl and sanitizeHttpUrl validate schemes, control chars, length, and defaultHttps", () => {
  assert.equal(
    sanitizeHttpUrl("  https://harrhy.xyz/notes?a=1 "),
    "https://harrhy.xyz/notes?a=1",
  );
  assert.equal(
    sanitizeHttpUrl("http://localhost:4200/"),
    "http://localhost:4200/",
  );
  assert.equal(sanitizeHttpUrl("javascript:alert(1)"), null);
  assert.equal(
    sanitizeHttpUrl("javascript:alert(1)", { defaultHttps: true }),
    null,
  );
  assert.equal(
    sanitizeHttpUrl("mailto:jack@harrhy.xyz", { defaultHttps: true }),
    null,
  );
  assert.equal(
    sanitizeHttpUrl("ftp://files.example.com", { defaultHttps: true }),
    null,
  );
  assert.equal(sanitizeHttpUrl("https://example.com/\nattack"), null);
  assert.equal(
    sanitizeHttpUrl("https://example.com/long", { maxLength: 10 }),
    null,
  );
  assert.equal(
    parseHttpUrl("instagram.com/reel/abc", { defaultHttps: true })?.href,
    "https://instagram.com/reel/abc",
  );
  assert.equal(
    parseHttpUrl("localhost:4200/test", { defaultHttps: true })?.href,
    "https://localhost:4200/test",
  );
});
