/** Words for the bus layer; kept free of the map so tests can import it. */

/** Buses at least this late are ringed on the map. */
export const LATE_MINUTES = 5;

export function busTiming(status: string, mins: number | null): string {
  if (status === "on_time" || mins === 0) return "On time";
  if (mins === null)
    return status === "late"
      ? "Running late"
      : status === "early"
        ? "Running early"
        : "";
  const m = `${mins} ${mins === 1 ? "minute" : "minutes"}`;
  if (status === "late") return `${m} late`;
  if (status === "early") return `${m} early`;
  return "";
}

/** "28 buses running, 6 at least 5 minutes late." */
export function busSummary(
  buses: { status: string; mins_off: number | null }[],
): string {
  if (buses.length === 0) return "No Metrobus buses reporting right now.";
  const late = buses.filter(
    (b) => b.status === "late" && (b.mins_off ?? 0) >= LATE_MINUTES,
  ).length;
  const running = `${buses.length} ${buses.length === 1 ? "bus" : "buses"} running`;
  return late
    ? `${running}, ${late} at least ${LATE_MINUTES} minutes late.`
    : `${running}.`;
}
