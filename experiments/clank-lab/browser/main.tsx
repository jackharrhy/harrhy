import "@wterm/dom/css";
import "./lab.css";
import { createRoot, css, on, ref, type Handle } from "remix/component";
import { nodes, openLab, type Lab, type NodeName } from "./unlab.ts";
import {
  prepareScenario,
  type ProviderStatus,
  type Trace,
} from "./scenario.ts";

const evidenceLayout = css({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: ".75rem",
  borderBlockStart: "1px solid var(--rule)",
  padding: ".8rem 1rem",
  "& dl": { margin: 0, display: "grid", gap: ".35rem" },
  "& dt": { color: "var(--muted)", fontSize: ".8rem" },
  "& dd": { margin: 0, fontSize: ".9rem" },
  "& h3": { margin: "0 0 .35rem", fontSize: ".95rem" },
});

const roles = {
  node1: "Authority + provider 1",
  node2: "Client",
  node3: "Provider 2",
};
const Terminal = (
  handle: Handle<{ lab: Lab; name: NodeName; selected: boolean }>,
) => {
  const { lab, name } = handle.props;
  const screen = lab.screen(name);
  const mount = ref<HTMLElement>((host) => {
    void screen
      ?.mount(host)
      .then(() => screen.setVisible(handle.props.selected))
      .catch((error: unknown) => {
        host.textContent = `Terminal unavailable: ${String(error)}`;
      });
  });
  return () => {
    screen?.setVisible(handle.props.selected);
    return (
      <div
        class="terminal-host"
        aria-label={`${name} guest terminal`}
        hidden={!handle.props.selected}
        mix={mount}
      />
    );
  };
};

function Workbench(handle: Handle) {
  let lab: Lab | undefined;
  let scenario: Awaited<ReturnType<typeof prepareScenario>> | undefined;
  let selected: NodeName = "node1";
  let status = "Not started";
  let error = "";
  let busy = false;
  let trace: Array<Trace & { sequence: number; at: string }> = [];
  let sequence = 0;
  let fixtureStarted = false;
  let fixtureResult = "";
  const providers: Partial<Record<1 | 2, ProviderStatus>> = {};
  let log: HTMLElement | undefined;
  const logRef = ref<HTMLElement>((element) => {
    log = element;
  });

  function record(event: Trace) {
    const atEnd =
      log && log.scrollHeight - log.scrollTop - log.clientHeight < 24;
    trace = [
      ...trace.slice(-99),
      {
        ...event,
        sequence: ++sequence,
        at: `${((lab?.now() ?? 0) / 1000).toFixed(1)}s`,
      },
    ];
    handle.update();
    if (atEnd)
      handle.queueTask(() => {
        if (log) log.scrollTop = log.scrollHeight;
      });
  }

  async function perform(task: () => Promise<void>) {
    if (busy) return;
    busy = true;
    error = "";
    handle.update();
    try {
      await task();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      record({ source: "Runner", title: "Action failed", detail: error });
      if (!scenario) status = "Startup failed; reload to retry";
    } finally {
      busy = false;
      handle.update();
    }
  }

  function boot() {
    return perform(async () => {
      status = "Booting three guests…";
      handle.update();
      const held = Promise.withResolvers<void>();
      const ready = Promise.withResolvers<void>();
      void navigator.locks
        .request("clank-lab", { ifAvailable: true }, async (lock) => {
          if (!lock)
            throw new Error(
              "Clank Lab is open in another tab. Close it, then reload this page.",
            );
          const opened = await openLab();
          lab = opened;
          opened.store.subscribe(() => handle.update());
          window.addEventListener(
            "pagehide",
            () => {
              opened.dispose();
              held.resolve();
            },
            { once: true },
          );
          try {
            await opened.boot();
            status = "Preparing scenario…";
            record({
              source: "unLAB",
              title: "Three guests ready",
              detail: "Alpine booted on the isolated virtual LAN.",
            });
            scenario = await prepareScenario(opened, record);
            status = "Ready";
            ready.resolve();
          } catch (bootError) {
            ready.reject(bootError);
          }
          await held.promise;
        })
        .catch(ready.reject);
      await ready.promise;
    });
  }

  function runScenario() {
    if (!scenario || fixtureStarted) return;
    return perform(async () => {
      fixtureStarted = true;
      fixtureResult = "Running bounded scenario…";
      try {
        await scenario?.((snapshot) => {
          providers[snapshot.provider] = snapshot;
          handle.update();
        });
        fixtureResult = "Scenario verified";
      } catch (runError) {
        fixtureResult = "Scenario failed; reload to retry";
        throw runError;
      }
    });
  }

  return () => (
    <main>
      <header class="heading">
        <div>
          <h1>Clank Lab</h1>
          <p>
            Three synthetic nodes on separate in-browser data and authority
            networks.
          </p>
        </div>
        <div class="boot">
          <span role="status">{status}</span>
          {!lab && (
            <button
              type="button"
              class="primary"
              disabled={busy}
              mix={on("click", boot)}
            >
              Start lab
            </button>
          )}
        </div>
      </header>
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      <div class="bench">
        <section class="console" aria-labelledby="rack-heading">
          <header class="pane-heading">
            <h2 id="rack-heading">Rack</h2>
            <span>
              <code>switch0</code> data · <code>control</code> authority
            </span>
          </header>
          <ul class="rack" aria-label="Select a node terminal">
            {nodes.map((name, index) => {
              const machine = lab?.store.state.machines[name];
              const life = machine?.life;
              const [plug, authority] =
                life && "plugs" in life ? life.plugs : [];
              return (
                <li key={name}>
                  <button
                    type="button"
                    aria-pressed={selected === name}
                    mix={on("click", () => {
                      selected = name;
                      handle.update();
                    })}
                  >
                    <span class="node">
                      <code>{name}</code>
                      <span>{roles[name]}</span>
                    </span>
                    <code class="address">10.88.0.{11 + index}</code>
                    <span
                      class="node-state"
                      data-up={
                        plug?.kind === "port" && plug.link === "up"
                          ? "true"
                          : undefined
                      }
                    >
                      {life?.phase === "ready" && plug?.kind === "port"
                        ? `Link ${plug.link}`
                        : (life?.phase ?? "Off")}
                      {authority?.kind === "port" &&
                        authority.link !== "up" && (
                          <>
                            <br />
                            Authority {authority.link}
                          </>
                        )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div class="pane-heading terminal-heading">
            <h2>
              Terminal <code>{selected}</code>
            </h2>
            <span>Guest output</span>
          </div>
          <div class="terminals">
            {!lab?.screen(selected) && <p>Waiting for {selected} to boot.</p>}
            {lab &&
              nodes.map((name) =>
                lab?.screen(name) ? (
                  <Terminal
                    key={name}
                    lab={lab}
                    name={name}
                    selected={selected === name}
                  />
                ) : null,
              )}
          </div>
        </section>
        <section class="scenario" aria-labelledby="scenario-heading">
          <header class="pane-heading">
            <h2 id="scenario-heading">Scenario</h2>
            <span>Synthetic scope</span>
          </header>
          <p class="intro">
            Cut only provider 2’s authority link, then revoke the shared lease.
            Compare when each provider stops its client stream.
          </p>
          <div class="actions">
            <button
              type="button"
              disabled={busy || !scenario || fixtureStarted}
              mix={on("click", runScenario)}
            >
              Run stream scenario
            </button>
            <span role="status" aria-label="Scenario progress">
              {fixtureResult}
            </span>
          </div>
          <div mix={evidenceLayout} aria-label="Provider stream evidence">
            {([1, 2] as const).map((id) => {
              const provider = providers[id];
              const last = provider?.lastEnqueueAt;
              return (
                <section key={id} aria-label={`Provider ${id} stream`}>
                  <h3>
                    Provider {id} <code>node{id === 1 ? 1 : 3}</code>
                  </h3>
                  <dl>
                    <div>
                      <dt>Authority connectivity</dt>
                      <dd>
                        {provider?.reconnectConfirmed
                          ? "Reconnect confirmed"
                          : provider?.authorityReach === "reachable"
                            ? "Reachable"
                            : provider?.authorityReach === "unreachable"
                              ? "Unreachable"
                              : "Not observed"}
                      </dd>
                    </div>
                    <div>
                      <dt>Stream state</dt>
                      <dd>
                        {provider?.stopReason === "revoked"
                          ? "Stopped on revocation"
                          : provider?.stopReason === "expired"
                            ? "Stopped at lease expiry"
                            : provider?.stopReason === "delivery-failed"
                              ? "Delivery failed"
                              : provider
                                ? "Streaming"
                                : "Not started"}
                      </dd>
                    </div>
                    <div>
                      <dt>Last enqueue (UTC)</dt>
                      <dd>
                        {last != null ? (
                          <>
                            <time dateTime={new Date(last).toISOString()}>
                              <code>
                                {new Date(last).toISOString().slice(11, 23)}
                              </code>
                            </time>
                            <code> · #{provider?.lastSeq}</code>
                          </>
                        ) : (
                          "None observed"
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Lease deadline (UTC)</dt>
                      <dd>
                        {provider ? (
                          <time
                            dateTime={new Date(
                              provider.expiresAt,
                            ).toISOString()}
                          >
                            <code>
                              {new Date(provider.expiresAt)
                                .toISOString()
                                .slice(11, 23)}
                            </code>
                          </time>
                        ) : (
                          "—"
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Frames received</dt>
                      <dd>{provider?.clientReceived ?? "—"}</dd>
                    </div>
                  </dl>
                </section>
              );
            })}
          </div>
          <div class="pane-heading trace-heading">
            <h2>Scenario trace</h2>
            <span>{trace.length ? `${trace.length} shown` : "No events"}</span>
          </div>
          <div
            class="trace"
            role="log"
            aria-label="Scenario trace"
            tabIndex={0}
            mix={logRef}
          >
            {!trace.length && (
              <p>
                Start the lab to see events from the guests and virtual switch.
              </p>
            )}
            <ol>
              {trace.map(
                ({ sequence: entrySequence, at, source, title, detail }) => (
                  <li key={entrySequence}>
                    <div class="event-meta">
                      <code>
                        #{String(entrySequence).padStart(2, "0")} / {at}
                      </code>
                      <span>{source}</span>
                    </div>
                    <strong>{title}</strong>
                    <p>{detail}</p>
                  </li>
                ),
              )}
            </ol>
          </div>
        </section>
      </div>
      <footer>
        Runs locally with <span>unLAB</span> · No external forwards or host
        connection
      </footer>
    </main>
  );
}

createRoot(document.querySelector("#app")!).render(<Workbench />);
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
