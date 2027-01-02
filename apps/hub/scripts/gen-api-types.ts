import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  PUBLIC_API_ENDPOINT_ROUTE_KEYS,
  type PublicApiEndpointRouteKey,
} from "../src/api/routes.ts";

const hubRoot = resolve(import.meta.dirname, "..");
const repoRoot = resolve(hubRoot, "../..");
const tsrsBin = resolve(repoRoot, "node_modules/.bin/tsrs");
const vpBin = resolve(repoRoot, "node_modules/.bin/vp");
const outFile = resolve(hubRoot, "src/api/response-types.gen.ts");

function findFileRecursive(dir: string, targetName: string): string | null {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, targetName);
      if (found) return found;
    } else if (entry.name === targetName) {
      return full;
    }
  }
  return null;
}

function findMatchingBrace(source: string, openIndex: number): number {
  let depth = 0;
  let i = openIndex;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      i++;
      while (i < source.length) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

function isSingleObjectLiteral(typeExpr: string): boolean {
  const trimmed = typeExpr.trim();
  if (!trimmed.startsWith("{")) return false;
  return findMatchingBrace(trimmed, 0) === trimmed.length - 1;
}

function stripOptionalUndefined(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const optIdx = source.indexOf("?:", i);
    if (optIdx === -1) {
      out += source.slice(i);
      break;
    }
    out += source.slice(i, optIdx + 2);
    const valueStart = optIdx + 2;
    const semiIdx = findTopLevelSemicolon(source, valueStart);
    if (semiIdx === -1) {
      out += source.slice(valueStart);
      break;
    }
    const rawVal = source.slice(valueStart, semiIdx);
    const cleanedInner = stripOptionalUndefined(rawVal);
    out += cleanedInner.replace(/\s*\|\s*undefined\s*$/, "");
    i = semiIdx;
  }
  return out;
}

function cleanTypeSyntax(typeExpr: string): string {
  const withoutStorageBrands = typeExpr
    .replace(
      /\(\s*string\s*&\s*\{\s*(?:readonly\s+)?__orbitStorageDbValueRule:\s*[^}]+\}\s*\)/g,
      "string",
    )
    .replace(
      /\bstring\s*&\s*\{\s*(?:readonly\s+)?__orbitStorageDbValueRule:\s*[^}]+\}/g,
      "string",
    );
  const withRecords = withoutStorageBrands.replace(
    /\{\s*\[[A-Za-z_$][A-Za-z0-9_$]*:\s*string\]:\s*unknown;\s*\}/g,
    "Record<string, unknown>",
  );
  return stripOptionalUndefined(withRecords);
}
function stripReadonlyModifiers(typeExpr: string): string {
  return cleanTypeSyntax(
    typeExpr.replace(/^(\s*)readonly\s+(?=[A-Za-z0-9_$"'[])/gm, "$1"),
  );
}

function findTopLevelSemicolon(source: string, startIndex: number): number {
  let depth = 0;
  let i = startIndex;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      i++;
      while (i < source.length) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === "{" || ch === "(" || ch === "[") depth++;
    else if (ch === "}" || ch === ")" || ch === "]") depth--;
    else if (ch === ";" && depth === 0) return i;
    i++;
  }
  return -1;
}

const BUILTIN_TS_TYPES = new Set([
  "Array",
  "ArrayBuffer",
  "ReadonlyArray",
  "Record",
  "Partial",
  "Required",
  "Readonly",
  "Exclude",
  "Extract",
  "Pick",
  "Omit",
  "NonNullable",
]);

function tryLookupSymbolInDts(
  dtsSource: string,
  symbolName: string,
): string | null {
  const typeRe = new RegExp(
    `^(?:export\\s+)?(?:declare\\s+)?type\\s+${symbolName}\\s*=\\s*`,
    "m",
  );
  const typeMatch = typeRe.exec(dtsSource);
  if (typeMatch) {
    const rhsStart = typeMatch.index + typeMatch[0].length;
    const semi = findTopLevelSemicolon(dtsSource, rhsStart);
    if (semi !== -1) {
      return dtsSource.slice(rhsStart, semi).trim();
    }
  }

  const ifaceRe = new RegExp(
    `^(?:export\\s+)?(?:declare\\s+)?interface\\s+${symbolName}\\s*\\{`,
    "m",
  );
  const ifaceMatch = ifaceRe.exec(dtsSource);
  if (ifaceMatch) {
    const braceStart = ifaceMatch.index + ifaceMatch[0].length - 1;
    const braceEnd = findMatchingBrace(dtsSource, braceStart);
    if (braceEnd !== -1) {
      return dtsSource.slice(braceStart, braceEnd + 1);
    }
  }

  return null;
}

function lookupSymbolInDts(dtsSource: string, symbolName: string): string {
  const found = tryLookupSymbolInDts(dtsSource, symbolName);
  if (found !== null) return found;
  throw new Error(
    `Could not locate declaration for "${symbolName}" in emitted .d.ts`,
  );
}

function resolveDtsPath(fromDir: string, specifier: string): string {
  const candidates = [
    resolve(fromDir, specifier.replace(/\.tsx?$/, ".d.ts")),
    resolve(fromDir, `${specifier}.d.ts`),
    resolve(fromDir, specifier, "index.d.ts"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    `Could not resolve emitted .d.ts for import("${specifier}") from ${fromDir}`,
  );
}

function inlineDtsImports(
  typeExpr: string,
  currentDtsPath: string,
  seen = new Set<string>(),
): string {
  const importRe = /import\("([^"]+)"\)\.([A-Za-z_$][A-Za-z0-9_$]*)/g;
  const withImportsResolved = typeExpr.replace(
    importRe,
    (_full, spec: string, sym: string) => {
      const targetDts = resolveDtsPath(dirname(currentDtsPath), spec);
      const cacheKey = `${targetDts}#${sym}`;
      if (seen.has(cacheKey)) {
        throw new Error(`Circular type reference while expanding ${cacheKey}`);
      }
      const nextSeen = new Set(seen);
      nextSeen.add(cacheKey);
      const targetSource = readFileSync(targetDts, "utf8");
      const raw = lookupSymbolInDts(targetSource, sym);
      const expanded = inlineDtsImports(raw, targetDts, nextSeen);
      return expanded.includes("|") ? `(${expanded})` : expanded;
    },
  );

  // Also inline any same-file PascalCase type/interface symbols referenced in this .d.ts
  const currentSource = existsSync(currentDtsPath)
    ? readFileSync(currentDtsPath, "utf8")
    : "";
  const withLocalsResolved = currentSource
    ? withImportsResolved.replace(
        /\b([A-Z][A-Za-z0-9_$]*)\b(?!\s*:)/g,
        (full, sym: string) => {
          if (BUILTIN_TS_TYPES.has(sym)) return full;
          const cacheKey = `${currentDtsPath}#${sym}`;
          if (seen.has(cacheKey)) return full;
          const localRaw = tryLookupSymbolInDts(currentSource, sym);
          if (localRaw === null) return full;
          const nextSeen = new Set(seen);
          nextSeen.add(cacheKey);
          const expanded = inlineDtsImports(localRaw, currentDtsPath, nextSeen);
          return expanded.includes("|") ? `(${expanded})` : expanded;
        },
      )
    : withImportsResolved;

  return stripReadonlyModifiers(withLocalsResolved);
}

function formatTs(source: string, filename = "response-types.ts"): string {
  const res = spawnSync(vpBin, ["fmt", `--stdin-filepath=${filename}`], {
    cwd: repoRoot,
    input: source,
    encoding: "utf8",
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`vp fmt failed:\n${res.stderr}`);
  }
  return res.stdout;
}

function responseTypeName(key: PublicApiEndpointRouteKey): string {
  return `${key[0]!.toUpperCase()}${key.slice(1)}Response`;
}

function buildProbeSource(): string {
  const lines = [
    'import type { ApiResponseFormat, TypedResponse } from "../../../src/api/http-cache.ts";',
    'import type { PublicApiActions } from "../../../src/routers/api.tsx";',
    "",
    "type ExtractTyped<K extends keyof PublicApiActions> = Extract<",
    "  Awaited<ReturnType<PublicApiActions[K]>>,",
    "  TypedResponse<unknown, ApiResponseFormat>",
    ">;",
    "",
    "type PayloadOf<K extends keyof PublicApiActions> = [ExtractTyped<K>] extends [",
    "  never,",
    "]",
    '  ? ["UNANCHORED_PUBLIC_API_ENDPOINT", K]',
    "  : ExtractTyped<K> extends TypedResponse<infer T, ApiResponseFormat>",
    "    ? T",
    "    : never;",
    "",
    "type FormatOf<K extends keyof PublicApiActions> = [ExtractTyped<K>] extends [",
    "  never,",
    "]",
    '  ? "unanchored"',
    "  : ExtractTyped<K> extends TypedResponse<unknown, infer F>",
    "    ? F",
    "    : never;",
    "",
    "type Expand<T> = T extends",
    "  | string",
    "  | number",
    "  | boolean",
    "  | bigint",
    "  | null",
    "  | undefined",
    "  ? T",
    "  : T extends ArrayBuffer",
    "    ? ArrayBuffer",
    "    : T extends readonly unknown[]",
    '      ? number extends T["length"]',
    "        ? Array<Expand<T[number]>>",
    "        : { -readonly [K in keyof T]: Expand<T[K]> }",
    "      : T extends (...args: never[]) => unknown",
    "        ? T",
    "        : T extends object",
    "          ? {",
    '              -readonly [K in keyof T]: K extends "credit"',
    "                ? T[K] extends string",
    "                  ? string",
    "                  : Expand<T[K]>",
    "                : Expand<T[K]>;",
    "            }",
    "          : T;",
    "",
    "function shape<K extends keyof PublicApiActions>(): PayloadOf<K> extends infer U",
    "  ? U extends unknown",
    "    ? Expand<U>",
    "    : never",
    "  : never {",
    "  return undefined as never;",
    "}",
    "",
    "function format<K extends keyof PublicApiActions>(): FormatOf<K> {",
    "  return undefined as never;",
    "}",
    "",
  ];

  for (const key of PUBLIC_API_ENDPOINT_ROUTE_KEYS) {
    lines.push(`export const shape_${key} = shape<"${key}">();`);
    lines.push(`export const format_${key} = format<"${key}">();`);
  }

  return `${lines.join("\n")}\n`;
}

function main() {
  const cacheDir = resolve(
    hubRoot,
    `node_modules/.cache/gen-api-types-${process.pid}`,
  );
  mkdirSync(join(cacheDir, "out"), { recursive: true });

  try {
    const probePath = join(cacheDir, "probe.ts");
    const tsconfigPath = join(cacheDir, "tsconfig.json");
    writeFileSync(probePath, buildProbeSource(), "utf8");
    writeFileSync(
      tsconfigPath,
      JSON.stringify(
        {
          extends: "../../../tsconfig.json",
          compilerOptions: {
            noEmit: false,
            declaration: true,
            emitDeclarationOnly: true,
            rootDir: "../../../../..",
            outDir: "./out",
          },
          files: ["./probe.ts"],
          include: [],
        },
        null,
        2,
      ),
      "utf8",
    );

    const emitRes = spawnSync(tsrsBin, ["-p", tsconfigPath], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    if (emitRes.error) throw emitRes.error;
    if (emitRes.status !== 0) {
      const combined = `${emitRes.stdout}\n${emitRes.stderr}`.trim();
      const nonPortabilityErrors = combined
        .split("\n")
        .map((line) => line.trim())
        .filter(
          (line) =>
            line.length > 0 &&
            /error TS\d+:/.test(line) &&
            !/error TS(2883|4058):/.test(line),
        );
      if (nonPortabilityErrors.length > 0) {
        throw new Error(
          `tsrs declaration emit failed:\n${nonPortabilityErrors.join("\n")}`,
        );
      }
    }

    const probeDtsPath = findFileRecursive(join(cacheDir, "out"), "probe.d.ts");
    if (!probeDtsPath) {
      throw new Error("tsrs did not emit probe.d.ts");
    }
    const probeDts = readFileSync(probeDtsPath, "utf8");

    const shapes = new Map<PublicApiEndpointRouteKey, string>();
    const formats = new Map<PublicApiEndpointRouteKey, string>();
    for (const chunk of probeDts.split(/(?=^export )/m)) {
      const m =
        /^export declare const (shape|format)_(\w+):\s*([\s\S]*);\s*$/.exec(
          chunk.trim(),
        );
      if (!m) continue;
      const kind = m[1]!;
      const key = m[2] as PublicApiEndpointRouteKey;
      const body = m[3]!.trim();
      if (kind === "shape") shapes.set(key, body);
      else formats.set(key, body);
    }

    const rawExportDecls: Array<{
      key: PublicApiEndpointRouteKey;
      decl: string;
    }> = [];

    for (const key of PUBLIC_API_ENDPOINT_ROUTE_KEYS) {
      const rawShape = shapes.get(key);
      const rawFormat = formats.get(key);
      if (!rawShape || !rawFormat) {
        throw new Error(`Missing extracted shape/format for route "${key}"`);
      }
      if (
        rawFormat === '"unanchored"' ||
        rawShape.includes("UNANCHORED_PUBLIC_API_ENDPOINT")
      ) {
        throw new Error(
          `Route "${key}" in apps/hub/src/routers/api.tsx does not return a TypedResponse (use cachedJson, binaryResponse, or textResponse).`,
        );
      }

      const resolved = inlineDtsImports(rawShape, probeDtsPath);
      if (/\bimport\s*\(/.test(resolved)) {
        throw new Error(
          `Unresolved import(...) remained in extracted type for "${key}":\n${resolved}`,
        );
      }
      if (/\bany\b/.test(resolved)) {
        throw new Error(
          `Disallowed "any" type leaked into extracted type for "${key}":\n${resolved}`,
        );
      }
      if (
        /\b(ReturnType|Awaited|Parameters|Extract|Pick|Omit)\b/.test(resolved)
      ) {
        throw new Error(
          `Unexpanded TypeScript utility type remained in "${key}":\n${resolved}`,
        );
      }

      const typeName = responseTypeName(key);
      const formatLabel = JSON.parse(rawFormat) as string;
      const headerComment =
        formatLabel === "json"
          ? ""
          : `// HTTP 200 · Content-Type: ${formatLabel}\n`;
      const rawExportDecl = isSingleObjectLiteral(resolved)
        ? `${headerComment}export interface ${typeName} ${resolved}`
        : `${headerComment}export type ${typeName} = ${resolved};`;
      rawExportDecls.push({ key, decl: rawExportDecl });
    }

    const SPLIT_MARKER = "// __API_RESPONSE_TYPE_SPLIT__";
    const formattedBatch = formatTs(
      rawExportDecls.map((d) => d.decl).join(`\n\n${SPLIT_MARKER}\n\n`),
      "snippets.ts",
    );
    const formattedChunks = formattedBatch
      .split(SPLIT_MARKER)
      .map((chunk) => chunk.trim());
    if (formattedChunks.length !== rawExportDecls.length) {
      throw new Error("Unexpected chunk count after formatting API types");
    }

    const exportedDecls: string[] = [];
    const displaySnippets = new Map<PublicApiEndpointRouteKey, string>();
    rawExportDecls.forEach(({ key }, idx) => {
      const formattedExportDecl = formattedChunks[idx]!;
      const displaySnippet = formattedExportDecl.replace(
        /^(\/\/[^\n]*\n)?export (interface|type) /,
        "$1$2 ",
      );
      exportedDecls.push(formattedExportDecl);
      displaySnippets.set(key, displaySnippet);
    });

    // Compile-time verification: standalone declarations + bidirectional equivalence against PublicApiActions
    const verifyPath = join(cacheDir, "verify.ts");
    const verifyConfigPath = join(cacheDir, "tsconfig.verify.json");
    const verifyLines = [
      'import type { ApiResponseFormat, TypedResponse } from "../../../src/api/http-cache.ts";',
      'import type { PublicApiActions } from "../../../src/routers/api.tsx";',
      "",
      ...exportedDecls,
      "",
      "type WireJson<T> = T extends string",
      "  ? string extends T",
      "    ? string",
      "    : T extends { readonly __orbitStorageDbValueRule: string }",
      "      ? string",
      "      : T",
      "  : T extends number | boolean | bigint | null | undefined",
      "    ? T",
      "  : T extends ArrayBuffer",
      "    ? ArrayBuffer",
      "    : T extends readonly unknown[]",
      '      ? number extends T["length"]',
      "        ? Array<WireJson<T[number]>>",
      "        : { -readonly [K in keyof T]: WireJson<T[K]> }",
      "      : T extends (...args: never[]) => unknown",
      "        ? T",
      "        : T extends object",
      "          ? {",
      '              -readonly [K in keyof T]: K extends "credit"',
      "                ? T[K] extends string",
      "                  ? string",
      "                  : WireJson<T[K]>",
      "                : WireJson<T[K]>;",
      "            }",
      "          : T;",
      "",
      "type PayloadOf<K extends keyof PublicApiActions> = Extract<",
      "  Awaited<ReturnType<PublicApiActions[K]>>,",
      "  TypedResponse<unknown, ApiResponseFormat>",
      "> extends TypedResponse<infer T, ApiResponseFormat>",
      "  ? T extends unknown",
      "    ? WireJson<T>",
      "    : never",
      "  : never;",
      "",
      "function assertBidirectional<A extends B, B>(..._check: [B] extends [A] ? [] : [never]) {}",
      "",
    ];
    for (const key of PUBLIC_API_ENDPOINT_ROUTE_KEYS) {
      const typeName = responseTypeName(key);
      verifyLines.push(
        `assertBidirectional<${typeName}, PayloadOf<"${key}">>();`,
      );
    }
    writeFileSync(verifyPath, `${verifyLines.join("\n")}\n`, "utf8");
    writeFileSync(
      verifyConfigPath,
      JSON.stringify(
        {
          extends: "../../../tsconfig.json",
          compilerOptions: { noEmit: true },
          files: ["./verify.ts"],
          include: [],
        },
        null,
        2,
      ),
      "utf8",
    );

    const verifyRes = spawnSync(tsrsBin, ["-p", verifyConfigPath], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    if (verifyRes.error) throw verifyRes.error;
    if (verifyRes.status !== 0) {
      throw new Error(
        `Generated API response types failed standalone/assignability verification:\n${verifyRes.stdout}\n${verifyRes.stderr}`,
      );
    }

    const mapEntries = PUBLIC_API_ENDPOINT_ROUTE_KEYS.map(
      (key) => `  ${key}: ${JSON.stringify(displaySnippets.get(key)!)},`,
    ).join("\n");
    const typeMapEntries = PUBLIC_API_ENDPOINT_ROUTE_KEYS.map(
      (key) => `  readonly ${key}: ${responseTypeName(key)};`,
    ).join("\n");

    const fileSource = [
      "// AUTO-GENERATED by `pnpm --filter @harrhy/hub run gen:api-types` from `apps/hub/src/routers/api.tsx`.",
      "// Do not hand-edit — update the router action or Orb return types and re-run `gen:api-types`.",
      "",
      ...exportedDecls.flatMap((decl) => [decl, ""]),
      "export interface PublicApiGeneratedResponses {",
      typeMapEntries,
      "}",
      "",
      "export const PUBLIC_API_RESPONSE_TYPES = {",
      mapEntries,
      "} as const;",
      "",
    ].join("\n");

    writeFileSync(outFile, formatTs(fileSource, outFile), "utf8");
    console.log(
      `Generated ${PUBLIC_API_ENDPOINT_ROUTE_KEYS.length} public API response types -> ${outFile}`,
    );
  } finally {
    rmSync(cacheDir, { recursive: true, force: true });
  }
}

main();
