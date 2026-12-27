/** Floating Where the Plow sidebar/drawer component: header, search, storm, layers, alerts, MCP & links. */
import { useStore } from "@harrhy/orbit/remix";
import { copyTextToClipboard } from "@harrhy/ui/copy-button";
import {
  Button,
  Checkbox,
  Input,
  Notice,
  Stack,
  Textarea,
} from "@harrhy/ui/native";
import { checkboxLabelStyles } from "@harrhy/ui/recipes";
import { on, ref, type Handle } from "remix/component";
import { API_ORIGIN } from "../../brand.ts";
import { plowRoutes } from "../../plow/routes.ts";
import {
  floatStyles,
  honeypotStyles,
  kofiStyles,
  linkListStyles,
  mcpStyles,
  panelStyles,
  stormLineStyles,
} from "../../views/plow/map-styles.ts";
import {
  growStyles,
  mutedStyles,
  SOURCE_URL,
} from "../../views/plow/styles.ts";
import { PlowLayersSection } from "./panel-layers.tsx";
import { PlowAddressSearch } from "./search.tsx";
import type { PlowStore } from "./store.ts";
import { StormSection } from "./storm.tsx";

function PlowAlertsSection(handle: Handle<{ signup: string | null }>) {
  return () => {
    const { signup } = handle.props;
    return (
      <details id="plow-sec-alerts" open={signup ? true : undefined}>
        <summary>Street alerts</summary>
        <div>
          {signup === "check_email" ? (
            <Notice tone="success">Check your email to confirm.</Notice>
          ) : null}
          <form method="post" action={plowRoutes.signup.href()}>
            <Stack>
              <p mix={[mutedStyles]}>
                Plow alerts for your street are coming. Leave your email and
                we'll let you know.
              </p>
              <Input
                name="email"
                type="email"
                autocomplete="email"
                placeholder="you@example.com"
                required
                aria-label="Email"
              />
              <Input
                name="name"
                autocomplete="name"
                placeholder="Name (optional)"
                aria-label="Name"
              />
              <Textarea
                name="note"
                rows={2}
                maxLength={1000}
                placeholder="Anything you'd like to share? (optional)"
                aria-label="Note"
              />
              <input
                name="website"
                tabIndex={-1}
                autocomplete="off"
                aria-hidden="true"
                mix={[honeypotStyles]}
              />
              <label mix={[checkboxLabelStyles]}>
                <Checkbox name="wants_projects" />
                <span>Also tell me about Jack's other projects</span>
              </label>
              <label mix={[checkboxLabelStyles]}>
                <Checkbox name="wants_siliconharbour" />
                <span>Silicon Harbour tech news</span>
              </label>
              <Button type="submit" variant="primary">
                Email me
              </Button>
            </Stack>
          </form>
        </div>
      </details>
    );
  };
}

function PlowMoreSection(handle: Handle<{ store: PlowStore }>) {
  let copyLabel = "Copy";
  let copyTimer: number | undefined;
  let mcpInputEl: HTMLInputElement | undefined;

  handle.signal.addEventListener("abort", () => {
    window.clearTimeout(copyTimer);
  });

  async function copyMcpUrl() {
    const url = handle.props.store.mcpUrl;
    if (await copyTextToClipboard(url)) {
      copyLabel = "Copied";
    } else {
      mcpInputEl?.select();
      copyLabel = "Press Ctrl+C";
    }
    void handle.update();
    window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => {
      if (handle.signal.aborted) return;
      copyLabel = "Copy";
      void handle.update();
    }, 2000);
  }

  return () => {
    const { store } = handle.props;
    return (
      <details id="plow-sec-more">
        <summary>Replay &amp; more</summary>
        <div>
          <nav mix={[linkListStyles]} aria-label="More">
            <a class="plow-replay-link" href={store.replayHref}>
              Make a replay video
            </a>
            <button
              type="button"
              id="plow-open-changelog"
              mix={on("click", () => store.openChangelog())}
            >
              What's new
            </button>
            <a href={API_ORIGIN}>Public API</a>
            <a href={SOURCE_URL}>Source code</a>
          </nav>
          <h2>MCP server</h2>
          <div mix={[mcpStyles]}>
            <Input
              id="plow-mcp-url"
              readOnly
              value={store.mcpUrl}
              aria-label="MCP server URL"
              mix={[
                ref((node) => {
                  mcpInputEl = node;
                }),
                on("focus", (event) => {
                  event.currentTarget.select();
                }),
              ]}
            />
            <Button
              id="plow-mcp-copy"
              type="button"
              variant="secondary"
              mix={on("click", copyMcpUrl)}
            >
              {copyLabel}
            </Button>
          </div>
          <h2>About</h2>
          <p mix={[mutedStyles]}>
            Built by <a href="https://jackharrhy.dev">Jack Harrhy</a>. Vehicle
            positions come from {store.sources.map((s) => s.name).join(", ")}.
            Highway cameras © Government of Newfoundland and Labrador; webcams
            by NTV. Address search by Nominatim, map data © OpenStreetMap
            contributors.
          </p>
        </div>
      </details>
    );
  };
}

export function PlowPanel(handle: Handle<{ store: PlowStore }>) {
  useStore(handle, handle.props.store);

  return () => {
    const { store } = handle.props;
    return (
      <section
        id="plow-panel"
        data-collapsed={store.menuOpen ? "false" : "true"}
        mix={[floatStyles, panelStyles]}
        aria-label="Where the Plow"
      >
        <header>
          <div mix={[growStyles]}>
            <h1>Where the Plow</h1>
            <p id="plow-status" mix={[mutedStyles]} aria-live="polite">
              {store.statusText}
            </p>
            <button
              id="plow-storm-line"
              type="button"
              hidden={store.stormChips.length === 0}
              mix={[stormLineStyles, on("click", () => store.revealStorm())]}
              aria-controls="plow-sec-storm"
            >
              {store.stormChips.join(" · ")}
            </button>
          </div>
          <Button
            id="plow-menu-toggle"
            type="button"
            variant="secondary"
            data-menu-toggle
            aria-expanded={store.menuOpen ? "true" : "false"}
            aria-controls="plow-panel-body"
            mix={on("click", () => store.setMenuOpen(!store.menuOpen))}
          >
            {store.menuOpen ? "Close" : "Menu"}
          </Button>
        </header>
        <div data-search>
          <PlowAddressSearch
            id="plow-search"
            onPick={(r) => store.pickAddress(r)}
          />
        </div>
        <div id="plow-panel-body" data-panel-body>
          <StormSection store={store} />
          <PlowLayersSection store={store} />
          <PlowAlertsSection signup={store.signup} />
          <PlowMoreSection store={store} />
          <a href="https://ko-fi.com/N4N0OLPJS" mix={[kofiStyles]}>
            <img
              src="https://storage.ko-fi.com/cdn/cup-border.png"
              alt=""
              width="22"
              height="15"
            />
            Support me on Ko-fi
          </a>
        </div>
      </section>
    );
  };
}
