export function wantsJson(explicitFlag?: boolean): boolean {
  if (explicitFlag) return true;
  if (process.env.HARRHY_JSON === "1") return true;
  return !process.stdout.isTTY;
}

export function printJson(data: unknown): void {
  process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
}

export function formatTable(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)),
  );
  const fmt = (cols: readonly string[]) =>
    cols.map((c, i) => (c ?? "").padEnd(widths[i] ?? 0)).join("  ");
  const lines = [
    fmt(headers),
    widths.map((w) => "-".repeat(w)).join("  "),
    ...rows.map((row) => fmt(row)),
  ];
  return `${lines.join("\n")}\n`;
}

export function printTable(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): void {
  process.stdout.write(formatTable(headers, rows));
}

export function truncate(str: string, max: number): string {
  if (str.length <= max) return str;
  return `${str.slice(0, Math.max(0, max - 1))}…`;
}

export function parseDurationMs(raw: string): number | null {
  const m = /^(\d+)\s*(s|m|h|d)$/i.exec(raw.trim());
  if (!m) return null;
  const n = Number.parseInt(m[1]!, 10);
  const unit = m[2]!.toLowerCase();
  const mult =
    unit === "s"
      ? 1000
      : unit === "m"
        ? 60_000
        : unit === "h"
          ? 3_600_000
          : 86_400_000;
  return n * mult;
}
