/** Words for the power layer; kept free of the map so tests can import it. */

const n = new Intl.NumberFormat("en-CA");

export function powerSummary(customers: number, outages: number): string {
  if (outages === 0) return "No power outages right now.";
  return `${n.format(customers)} ${customers === 1 ? "customer" : "customers"} without power in ${outages} ${outages === 1 ? "outage" : "outages"}.`;
}

/** "3 hrs 20 min", "45 min", "2 days 4 hrs". */
export function duration(ms: number): string {
  const mins = Math.max(1, Math.round(ms / 60_000));
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 48) {
    const rest = mins % 60;
    return `${hrs} ${hrs === 1 ? "hr" : "hrs"}${rest ? ` ${rest} min` : ""}`;
  }
  const days = Math.floor(hrs / 24);
  return `${days} days ${hrs % 24} hrs`;
}
