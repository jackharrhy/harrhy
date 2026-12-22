/** Relative times for reports, on St. John's clocks. */

const ZONE = "America/St_Johns";
const CLOCK = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONE,
  hour: "numeric",
  minute: "2-digit",
});
const DAY_CLOCK = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONE,
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});
const DATE_CLOCK = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONE,
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE });

/** "2 hrs ago (10:30 p.m.)", with the weekday once it isn't today and the date after a week. */
export function ago(ms: number, now = Date.now()): string {
  const mins = Math.max(1, Math.round((now - ms) / 60_000));
  const hours = Math.round(mins / 60);
  const rel =
    mins < 60
      ? `${mins} min ago`
      : hours < 48
        ? `${hours} ${hours === 1 ? "hr" : "hrs"} ago`
        : `${Math.round(hours / 24)} days ago`;
  const sameDay = DAY.format(ms) === DAY.format(now);
  const at =
    hours >= 168
      ? DATE_CLOCK.format(ms)
      : (sameDay ? CLOCK : DAY_CLOCK).format(ms);
  return `${rel} (${at})`;
}

/** Hours since a report was updated; 99 (long stale) when it has no usable time. */
export function ageHours(updatedAt: unknown, now = Date.now()): number {
  const at = Number(updatedAt);
  return Number.isFinite(at) && at > 0 ? (now - at) / 3_600_000 : 99;
}
