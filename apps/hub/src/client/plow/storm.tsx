/** "Storm today": warnings, power, school closures, ferries and town notices in one place. */
import { useStore } from "@harrhy/orbit/remix";
import { on, ref, type Handle, type RemixNode } from "remix/component";
import { FERRY_LEVELS, type FerryFeature } from "../../feeds/closures.ts";
import { stormStyles } from "../../views/plow/map-styles.ts";
import { ago } from "./ago.ts";
import { powerSummary } from "./power-text.ts";
import type { PlowStore } from "./store.ts";
import { isHoliday, isLocalAlert, stormHeadline } from "./storm-text.ts";
import { busSummary } from "./transit-text.ts";

const REFRESH_MS = 3 * 60_000;
/** Long school lists are cut here, with a link to NL Schools for the rest. */
const SCHOOLS_SHOWN = 12;

const UNTIL = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/St_Johns",
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});

interface Alert {
  type: string;
  name: string;
  area: string;
  expires_at: number;
}
interface School {
  name: string;
  town: string;
  status: string;
  notes: string | null;
  region: string | null;
}
interface Closures {
  schools: { url: string; checked_at: number | null; list: School[] };
  notices: {
    list: {
      source: string;
      title: string;
      url: string;
      published_at: number;
    }[];
  };
}
interface Power {
  customers_out: number;
  outages: { started_at: number }[];
}
interface Transit {
  buses: { status: string; mins_off: number | null }[];
  notices: { route: string; text: string }[];
}

interface State {
  alerts: Alert[] | null;
  power: Power | null;
  closures: Closures | null;
  ferries: FerryFeature[] | null;
  transit: Transit | null;
}

async function get<T>(url: string, signal?: AbortSignal): Promise<T | null> {
  try {
    const res = await fetch(url, { signal });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

const levelOf = (level: string) =>
  FERRY_LEVELS.find((l) => l.level === level) ?? FERRY_LEVELS[3]!;

/** Services near the map's towns come first. */
const LOCAL_FERRY = /Bell Island|Portugal Cove/i;

/** One entry per ferry service that isn't running normally, local first, then latest. */
function disruptedFerries(ferries: FerryFeature[]) {
  const byService = new Map<string, FerryFeature["properties"]>();
  for (const f of ferries) {
    const p = f.properties;
    if (p.level !== "off" && p.level !== "alert") continue;
    if (!byService.has(p.service)) byService.set(p.service, p);
  }
  return [...byService.values()].toSorted(
    (a, b) =>
      Number(LOCAL_FERRY.test(b.service)) -
        Number(LOCAL_FERRY.test(a.service)) ||
      (b.updated_at ?? 0) - (a.updated_at ?? 0),
  );
}

function renderStormBody(s: State, onPower: () => void): RemixNode {
  const now = Date.now();
  const alerts = (s.alerts ?? [])
    .filter((a) => a.type !== "statement")
    .toSorted(
      (a, b) => Number(isLocalAlert(b.area)) - Number(isLocalAlert(a.area)),
    );
  const schools = s.closures?.schools.list ?? [];
  const weatherSchools = schools.filter((x) => !isHoliday(x.status));
  const holiday = schools.length - weatherSchools.length;
  const ferries = disruptedFerries(s.ferries ?? []);
  const notices = s.closures?.notices.list ?? [];
  const current = (s.power?.outages ?? []).filter((o) => o.started_at <= now);

  return (
    <>
      <section>
        <h3>Weather</h3>
        {alerts.length ? (
          <ul>
            {alerts.map((a, i) => (
              <li key={`${a.name}-${a.area}-${i}`}>
                <strong>{a.name}</strong>
                <span class="muted">{`${a.area}. Until ${UNTIL.format(a.expires_at)}.`}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p class="muted">
            No warnings, watches or advisories in Newfoundland and Labrador.
          </p>
        )}
      </section>

      {s.power ? (
        <section>
          <h3>Power</h3>
          <p>
            {powerSummary(s.power.customers_out, current.length)}{" "}
            {current.length ? (
              <button type="button" mix={on("click", onPower)}>
                Show on map
              </button>
            ) : null}
          </p>
        </section>
      ) : null}

      {s.closures ? (
        <section>
          <h3>Schools</h3>
          {weatherSchools.length ? (
            <ul>
              {weatherSchools.slice(0, SCHOOLS_SHOWN).map((x) => (
                <li key={`${x.name}-${x.town}`}>
                  <strong>{x.name}</strong>
                  <span>{`${x.town}: ${x.status}`}</span>
                  {x.notes && x.notes !== `${x.status}.` ? (
                    <span class="muted">{x.notes}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p class="muted">No schools closed or delayed for weather.</p>
          )}
          <p class="muted">
            {weatherSchools.length > SCHOOLS_SHOWN
              ? `And ${weatherSchools.length - SCHOOLS_SHOWN} more. `
              : ""}
            {holiday ? `${holiday} closed for the holiday. ` : ""}
            <a href={s.closures.schools.url} target="_blank" rel="noopener">
              NL Schools
            </a>
          </p>
        </section>
      ) : null}

      {s.transit ? (
        <section>
          <h3>Buses</h3>
          <p>{busSummary(s.transit.buses)}</p>
          {s.transit.notices.length ? (
            <ul>
              {s.transit.notices.map((n, i) => (
                <li key={`${n.route}-${i}`}>
                  <strong>{`Route ${n.route}`}</strong>
                  <span class="muted">{n.text}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <p class="muted">Metrobus Transit</p>
        </section>
      ) : null}

      {ferries.length ? (
        <section>
          <h3>Ferries</h3>
          <ul>
            {ferries.map((f) => (
              <li key={f.service}>
                <strong>{f.service}</strong>
                <span>
                  <span
                    class="dot"
                    style={{ background: levelOf(f.level).color }}
                  />
                  {levelOf(f.level).label}
                  {f.updated_at ? `, ${ago(f.updated_at)}` : ""}
                </span>
                {f.details ? (
                  <span class="muted clamp" title={f.details}>
                    {f.details}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          <p class="muted">511 NL</p>
        </section>
      ) : null}

      {notices.length ? (
        <section>
          <h3>Town notices</h3>
          <ul>
            {notices.map((x) => (
              <li key={x.url}>
                <a href={x.url} target="_blank" rel="noopener">
                  {x.title}
                </a>
                <span class="muted">{`${x.source}, ${ago(x.published_at)}`}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

export function StormSection(handle: Handle<{ store: PlowStore }>) {
  const { store } = handle.props;
  let loaded = false;
  let detailsEl: HTMLDetailsElement | undefined;
  let lastRevealSeq = store.stormRevealSeq;
  const state: State = {
    alerts: null,
    power: null,
    closures: null,
    ferries: null,
    transit: null,
  };

  useStore(handle, store, () => {
    const shouldScroll = store.stormRevealSeq !== lastRevealSeq;
    lastRevealSeq = store.stormRevealSeq;
    void handle.update();
    if (shouldScroll) {
      handle.queueTask(() => {
        detailsEl?.scrollIntoView({ block: "start", behavior: "smooth" });
      });
    }
  });

  async function load() {
    const [weather, power, closures, ferries, transit] = await Promise.all([
      get<{ alerts: Alert[] }>("/api/weather", handle.signal),
      get<Power>("/api/power", handle.signal),
      get<Closures>("/api/closures", handle.signal),
      get<{ features: FerryFeature[] }>("/api/ferries", handle.signal),
      get<Transit>("/api/transit", handle.signal),
    ]);
    if (handle.signal.aborted) return;
    state.alerts = weather?.alerts ?? state.alerts;
    state.power = power ?? state.power;
    state.closures = closures ?? state.closures;
    state.ferries = ferries?.features ?? state.ferries;
    state.transit = transit ?? state.transit;
    loaded = true;
    const chips = stormHeadline({
      alerts: state.alerts ?? [],
      customersOut: state.power?.customers_out ?? 0,
      schools: state.closures?.schools.list ?? [],
    });
    store.setStormChips(chips);
    void handle.update();
  }

  void load();
  const timer = window.setInterval(() => {
    if (!document.hidden) void load();
  }, REFRESH_MS);
  handle.signal.addEventListener("abort", () => window.clearInterval(timer));

  return () => (
    <details
      id="plow-sec-storm"
      hidden={!loaded}
      open={handle.props.store.stormOpen}
      mix={[
        stormStyles,
        ref((node) => {
          detailsEl = node;
        }),
        on("toggle", (event) => {
          handle.props.store.setStormOpen(event.currentTarget.open);
        }),
      ]}
    >
      <summary>Storm today</summary>
      <div id="plow-storm-body">
        {loaded
          ? renderStormBody(state, () => handle.props.store.showPowerOnMap())
          : null}
      </div>
    </details>
  );
}
