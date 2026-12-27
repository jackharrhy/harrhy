export type LogOutcome = "ok" | "degraded" | "error";

export function jsonSink(
  record: Readonly<Record<string, unknown>>,
  outcome: LogOutcome,
): void {
  const line = JSON.stringify(record);
  if (outcome === "error") console.error(line);
  else if (outcome === "degraded") console.warn(line);
  else console.log(line);
}
