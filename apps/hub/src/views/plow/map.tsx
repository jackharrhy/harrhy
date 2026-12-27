import { JsonScript } from "@harrhy/orbit/remix";
import {
  Button,
  Checkbox,
  Input,
  Notice,
  Stack,
  Textarea,
} from "@harrhy/ui/native";
import { checkboxLabelStyles } from "@harrhy/ui/recipes";
import type { Handle, RemixNode } from "remix/component";
import { PlowAddressSearch } from "../../client/plow/search.tsx";
import {
  PLOW_CHANGELOG,
  parseChangelog,
  parseInline,
} from "../../plow/changelog.ts";
import { API_ORIGIN } from "../../brand.ts";
import { plowRoutes } from "../../plow/routes.ts";
import type { PlowPublicSource } from "../../plow/sources.ts";
import { layersSection } from "./layers.tsx";
import {
  changelogStyles,
  dockStyles,
  dockToggleStyles,
  floatStyles,
  formatChangelogDate,
  honeypotStyles,
  kofiStyles,
  linkListStyles,
  mapFrameStyles,
  mapStyles,
  mcpStyles,
  panelStyles,
  rangeStyles,
  stormLineStyles,
  stormStyles,
} from "./map-styles.ts";
import { PlowShell, segmentButtons } from "./shell.tsx";
import {
  compactStyles,
  growStyles,
  mutedStyles,
  PLOW_TYPE_COLORS,
  segmentedStyles,
  SITE_TITLE,
  SOURCE_URL,
} from "./styles.ts";

function alertsSection(signup: string | null): RemixNode {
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
              Plow alerts for your street are coming. Leave your email and we'll
              let you know.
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
}

function moreSection(sources: readonly PlowPublicSource[]): RemixNode {
  return (
    <details id="plow-sec-more">
      <summary>Replay &amp; more</summary>
      <div>
        <nav mix={[linkListStyles]} aria-label="More">
          <a class="plow-replay-link" href={plowRoutes.replay.href()}>
            Make a replay video
          </a>
          <button type="button" id="plow-open-changelog">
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
            value={plowRoutes.mcp.href()}
            aria-label="MCP server URL"
          />
          <Button id="plow-mcp-copy" type="button" variant="secondary">
            Copy
          </Button>
        </div>
        <h2>About</h2>
        <p mix={[mutedStyles]}>
          Built by <a href="https://jackharrhy.dev">Jack Harrhy</a>. Vehicle
          positions come from {sources.map((s) => s.name).join(", ")}. Highway
          cameras © Government of Newfoundland and Labrador; webcams by NTV.
          Address search by Nominatim, map data © OpenStreetMap contributors.
        </p>
      </div>
    </details>
  );
}

function mapDock(): RemixNode {
  return (
    <section
      id="plow-dock"
      mix={[floatStyles, compactStyles, dockStyles]}
      aria-label="Map mode"
    >
      <div data-row>
        <span mix={[mutedStyles]}>Show</span>
        <div
          role="group"
          aria-label="Map mode"
          mix={[segmentedStyles, growStyles]}
        >
          <button type="button" id="plow-mode-live" aria-pressed="true">
            Plows now
          </button>
          <button type="button" id="plow-mode-coverage" aria-pressed="false">
            Where they've been
          </button>
        </div>
        <button
          type="button"
          id="plow-dock-toggle"
          mix={[dockToggleStyles]}
          aria-controls="plow-coverage"
          aria-expanded="true"
          aria-label="Hide time controls"
          title="Hide time controls"
          hidden
        />
      </div>
      <div id="plow-coverage" hidden>
        <div data-row>
          <div
            role="group"
            aria-label="Coverage window"
            mix={[segmentedStyles, growStyles]}
            id="plow-hours"
          >
            {segmentButtons(
              "data-hours",
              [
                ["6", "6h"],
                ["12", "12h"],
                ["24", "24h"],
                ["48", "48h"],
                ["custom", "Custom"],
              ],
              "24",
            )}
          </div>
          <div
            role="group"
            aria-label="Coverage style"
            mix={[segmentedStyles]}
            id="plow-style"
          >
            {segmentButtons(
              "data-style",
              [
                ["lines", "Lines"],
                ["heatmap", "Heat"],
              ],
              "lines",
            )}
          </div>
        </div>
        <div id="plow-range" data-row mix={[rangeStyles]} hidden>
          <Input id="plow-range-from" type="datetime-local" aria-label="From" />
          <span aria-hidden="true">to</span>
          <Input id="plow-range-to" type="datetime-local" aria-label="To" />
        </div>
        <div data-row>
          <Button id="plow-play" type="button" variant="secondary">
            Play
          </Button>
          <input
            id="plow-time"
            type="range"
            min="0"
            max="1000"
            value="1000"
            aria-label="Show coverage up to this time"
          />
          <select id="plow-speed" aria-label="Playback speed">
            <option value="30000">Slow</option>
            <option value="15000" selected>
              Normal
            </option>
            <option value="6000">Fast</option>
          </select>
        </div>
        <div data-row data-footer>
          <span id="plow-time-label" mix={[growStyles]}>
            Whole window
          </span>
          <span id="plow-coverage-status" />
          <a class="plow-replay-link" href={plowRoutes.replay.href()}>
            Make video
          </a>
        </div>
      </div>
    </section>
  );
}

function changelogDialog(): RemixNode {
  return (
    <dialog
      id="plow-changelog"
      mix={[changelogStyles]}
      aria-labelledby="plow-changelog-title"
    >
      <header>
        <h2 id="plow-changelog-title">What's new</h2>
        <form method="dialog">
          <Button type="submit" variant="secondary">
            Close
          </Button>
        </form>
      </header>
      {parseChangelog(PLOW_CHANGELOG).map((e) => (
        <article>
          <time dateTime={e.date}>{formatChangelogDate(e.date)}</time>
          <h3>{e.title}</h3>
          {e.paragraphs.map((p) => (
            <p>
              {parseInline(p).map((part) =>
                "strong" in part ? (
                  <strong>{part.strong}</strong>
                ) : "link" in part ? (
                  <a href={part.href}>{part.link}</a>
                ) : (
                  part.text
                ),
              )}
            </p>
          ))}
        </article>
      ))}
    </dialog>
  );
}

export function PlowMapPage(
  handle: Handle<{
    sources: readonly PlowPublicSource[];
    live: unknown;
    signup: string | null;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <PlowShell title={`${SITE_TITLE} · Newfoundland snowplow tracker`}>
        <div id="plow-app">
          <div mix={[mapFrameStyles]}>
            <div
              id="plow-map"
              mix={[mapStyles]}
              aria-label="Map of snowplow positions"
            />
          </div>

          <section
            id="plow-panel"
            data-collapsed={props.signup ? "false" : "true"}
            mix={[floatStyles, panelStyles]}
            aria-label="Where the Plow"
          >
            <header>
              <div mix={[growStyles]}>
                <h1>Where the Plow</h1>
                <p id="plow-status" mix={[mutedStyles]} aria-live="polite">
                  Loading vehicles…
                </p>
                <button
                  id="plow-storm-line"
                  type="button"
                  hidden
                  mix={[stormLineStyles]}
                  aria-controls="plow-sec-storm"
                />
              </div>
              <Button
                id="plow-menu-toggle"
                type="button"
                variant="secondary"
                data-menu-toggle
                aria-expanded={props.signup ? "true" : "false"}
                aria-controls="plow-panel-body"
              >
                {props.signup ? "Close" : "Menu"}
              </Button>
            </header>
            <div data-search>
              <PlowAddressSearch id="plow-search" />
            </div>
            <div id="plow-panel-body" data-panel-body>
              <details id="plow-sec-storm" hidden mix={[stormStyles]}>
                <summary>Storm today</summary>
                <div id="plow-storm-body" />
              </details>
              {layersSection(props.sources)}
              {alertsSection(props.signup)}
              {moreSection(props.sources)}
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

          {mapDock()}
          {changelogDialog()}
        </div>

        <JsonScript
          id="plow-boot"
          data={{
            sources: props.sources,
            live: props.live,
            types: PLOW_TYPE_COLORS,
          }}
        />
        <script type="module" src="/assets/plow-client.js" />
      </PlowShell>
    );
  };
}
