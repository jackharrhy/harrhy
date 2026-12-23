/** Words for the storm summary; kept free of the DOM so tests can import it. */

const n = new Intl.NumberFormat("en-CA");

/** Areas the map is about; warnings elsewhere in the province stay out of the headline. */
const LOCAL_AREAS =
  /St\. John's|Avalon|Corner Brook|Conception Bay|Paradise|Mount Pearl|Torbay/i;

export interface StormInput {
  alerts: { type: string; name: string; area: string }[];
  customersOut: number;
  schools: { status: string }[];
}

export const isHoliday = (status: string) => /holiday/i.test(status);
export const isLocalAlert = (area: string) => LOCAL_AREAS.test(area);

/** "Wind warning", "1,599 without power", "4 schools closed", "2 delayed". */
export function stormHeadline(s: StormInput): string[] {
  const out: string[] = [];
  const names = new Set(
    s.alerts
      .filter((a) => a.type !== "statement" && isLocalAlert(a.area))
      .map((a) => sentence(a.name)),
  );
  out.push(...names);
  if (s.customersOut > 0) out.push(`${n.format(s.customersOut)} without power`);
  const weather = s.schools.filter((x) => !isHoliday(x.status));
  const closed = weather.filter((x) => /^closed/i.test(x.status)).length;
  const other = weather.length - closed;
  if (closed)
    out.push(`${closed} ${closed === 1 ? "school" : "schools"} closed`);
  if (other)
    out.push(
      closed
        ? `${other} delayed or dismissed early`
        : `${other} ${other === 1 ? "school" : "schools"} delayed or dismissed early`,
    );
  return out;
}

function sentence(s: string): string {
  const lower = s.trim().toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}
