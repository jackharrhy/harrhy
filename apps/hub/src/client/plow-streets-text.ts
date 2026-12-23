/** Words for the streets layer; kept free of the map so tests can import it. */

const ZONE = "America/St_Johns";
const DAY_CLOCK = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONE,
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});

/** "Mon 11:00 p.m. to Tue 6:00 a.m.", or "until Tue 6:00 a.m." once it has started. */
export function removalWhen(
  startsAt: number,
  endsAt: number,
  now = Date.now(),
): string {
  return startsAt <= now
    ? `Under way until ${DAY_CLOCK.format(endsAt)}`
    : `${DAY_CLOCK.format(startsAt)} to ${DAY_CLOCK.format(endsAt)}`;
}

export function passesText(count: number): string {
  if (count === 0) return "No plow passes recorded in the past week.";
  return `${count} plow ${count === 1 ? "pass" : "passes"} in the past week.`;
}
