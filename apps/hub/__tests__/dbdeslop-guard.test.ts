import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...walkTsFiles(full));
    } else if (entry.endsWith(".ts") || entry.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

const SOURCE_ROOTS = [
  "apps/hub/src",
  "apps/infra/src",
  "packages/orbit/src",
  "packages/teacms/src",
];

test("dbdeslop guardrail: zero INSERT OR REPLACE / onConflictDoReplace in runtime SQL", () => {
  const violations: string[] = [];
  const re = /\bINSERT\s+OR\s+REPLACE\b|\.onConflictDoReplace\s*\(/i;
  for (const rootRel of SOURCE_ROOTS) {
    for (const file of walkTsFiles(path.join(REPO_ROOT, rootRel))) {
      const rel = path.relative(REPO_ROOT, file);
      const lines = readFileSync(file, "utf8").split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (line.trimStart().startsWith("//") || line.trimStart().startsWith("*")) continue;
        if (re.test(line)) {
          violations.push(`${rel}:${i + 1}: ${line.trim()}`);
        }
      }
    }
  }
  assert.deepEqual(
    violations,
    [],
    `Found INSERT OR REPLACE (dbdeslop #24 — silently fires ON DELETE CASCADE):\n${violations.join("\n")}`,
  );
});

test("dbdeslop guardrail: zero .where(undefined) on Drizzle .update() / .delete() chains", () => {
  const violations: string[] = [];
  const mutationWhereUndefinedRe =
    /\.(?:update|delete)\([^)]*\)[\s\S]{0,400}?\.where\(\s*(?:undefined\b|[^)]*\?\s*[^:]+:\s*undefined\b)/g;

  for (const rootRel of SOURCE_ROOTS) {
    for (const file of walkTsFiles(path.join(REPO_ROOT, rootRel))) {
      const rel = path.relative(REPO_ROOT, file);
      const src = readFileSync(file, "utf8");
      let m: RegExpExecArray | null;
      while ((m = mutationWhereUndefinedRe.exec(src)) !== null) {
        const lineNum = src.slice(0, m.index).split(/\r?\n/).length;
        violations.push(`${rel}:${lineNum}: ${m[0].replace(/\s+/g, " ").slice(0, 120)}`);
      }
    }
  }
  assert.deepEqual(
    violations,
    [],
    `Found potentially dropped .where(undefined) on .update()/.delete() (dbdeslop #17):\n${violations.join("\n")}`,
  );
});
