/**
 * Where the Plow browser client: mounts the Remix 3 floating panel, dock, and
 * changelog dialog over a MapLibre map with live Cap'n Web vehicles and layers.
 */
import {
  mountClientRoot,
  readJsonScript,
  recallStorage,
  rememberStorage,
} from "@harrhy/orbit/remix";
import maplibregl from "maplibre-gl";
import { isWebGlContextError } from "../map-kit/map.ts";
import { mountWebGlFallback } from "../map-kit/panel.tsx";
import maplibreCss from "maplibre-gl/dist/maplibre-gl.css?inline";
import { ref, type Handle } from "remix/component";
import type { PlowPublicSource } from "../../plow/sources.ts";
import { mapFrameStyles, mapStyles } from "../../views/plow/map-styles.ts";
import {
  createRenderPerfTracker,
  reportClientError,
} from "../client-telemetry.ts";
import { installCameras } from "./cameras.tsx";
import {
  createCoverageController,
  type CoverageController,
} from "./coverage.ts";
import { PlowChangelogDialog, PlowDock } from "./dock.tsx";
import {
  addPlowBaseSourcesAndLayers,
  LIVE_LAYERS,
  typeKey,
  type Collection,
  type PointFeature,
} from "./map-layers.ts";
import { mountOverlays } from "./overlays.tsx";
import { PlowPanel } from "./panel.tsx";
import { installPower, type PowerLayer } from "./power.tsx";
import { installRoads, type RoadsLayer } from "./roads.tsx";
import { PlowStore, type PlowTypeDef } from "./store.ts";
import { installStreets, type StreetsLayer } from "./streets.tsx";
import { installTransit, type TransitLayer } from "./transit.tsx";
import { createVehiclesController } from "./vehicles.tsx";
import { installWeather, type WeatherLayer } from "./weather.tsx";
import { installForecast, type ForecastLayer } from "./wind.tsx";

interface Boot {
  sources: PlowPublicSource[];
  live: Collection<PointFeature>;
  types: PlowTypeDef[];
}

const layerVis = (enabled: boolean) => (enabled ? "visible" : "none");

const POPUP_CSS = `
.plow-vehicle-tag .maplibregl-popup-tip { display: none; }
.plow-vehicle-tag .maplibregl-popup-content {
  background: rgb(255 255 255 / 0.94); color: #1f2933; border-radius: 0; padding: 4px 8px;
  border: 1px solid #d9dde1; box-shadow: 0 1px 2px rgb(0 0 0 / 0.12); font: 12px/1.35 system-ui, sans-serif;
  pointer-events: none;
}
.plow-vehicle { display: grid; gap: 1px; }
.plow-vehicle span { color: #5f6b76; font-size: 11px; white-space: nowrap; }
.maplibregl-ctrl-group, .maplibregl-ctrl-attrib, .maplibregl-ctrl-attrib-button { border-radius: 0 !important; }
.maplibregl-ctrl-group:not(:empty) { box-shadow: 0 1px 3px rgb(0 0 0 / 0.18); border: 1px solid #d9dde1; }
@media (max-width: 640px) {
  .maplibregl-ctrl-bottom-left, .maplibregl-ctrl-bottom-right { bottom: var(--plow-dock-height, 0px); }
}
`;

function PlowApp(
  handle: Handle<{
    store: PlowStore;
    onMapMount(container: HTMLElement, signal: AbortSignal): void;
  }>,
) {
  return () => {
    const { store, onMapMount } = handle.props;
    return (
      <>
        <div mix={[mapFrameStyles]}>
          <div
            id="plow-map"
            mix={[
              mapStyles,
              ref((node, signal) => {
                onMapMount(node, signal);
              }),
            ]}
            aria-label="Map of snowplow positions"
          />
        </div>
        <PlowPanel store={store} />
        <PlowDock store={store} />
        <PlowChangelogDialog store={store} />
      </>
    );
  };
}

mountClientRoot(
  "plow-app",
  (_appEl, pageSignal) => {
    const style = document.createElement("style");
    style.textContent = maplibreCss + POPUP_CSS;
    document.head.appendChild(style);
    pageSignal.addEventListener("abort", () => style.remove(), { once: true });

    const boot = readJsonScript<Partial<Boot>>("plow-boot") ?? {};

    const store = new PlowStore({
      sources: boot.sources ?? [],
      types: boot.types ?? [],
      signup: new URLSearchParams(location.search).get("signup"),
      mcpUrl: new URL("/mcp", location.origin).toString(),
      changelogOpen: location.hash === "#changelog",
    });

    const phone = window.matchMedia("(max-width: 640px)");
    const closePopovers = () => {
      if (phone.matches) store.setMenuOpen(false);
    };

    let map: maplibregl.Map | null = null;
    let coverageCtrl: CoverageController | null = null;
    let roadsLayer: RoadsLayer | null = null;
    let weatherLayer: WeatherLayer | null = null;
    let streetsLayer: StreetsLayer | null = null;
    let powerLayer: PowerLayer | null = null;
    let transitLayer: TransitLayer | null = null;
    let forecastLayer: ForecastLayer | null = null;

    const vehiclesCtrl = createVehiclesController(
      store,
      boot.live?.features ?? [],
    );

    function closeLayerPopups() {
      roadsLayer?.close();
      streetsLayer?.close();
      weatherLayer?.close();
      powerLayer?.close();
      transitLayer?.close();
    }

    function applyFilters() {
      if (!map) return;
      const expr: maplibregl.FilterSpecification = [
        "all",
        ["in", ["get", "source"], ["literal", [...store.enabledSources]]],
        ["in", ["get", "type_key"], ["literal", [...store.enabledTypes]]],
      ];
      for (const layer of [
        "plow-live",
        "plow-live-labels",
        "plow-recent",
        "plow-coverage-lines",
        "plow-coverage-heat",
      ]) {
        if (map.getLayer(layer)) map.setFilter(layer, expr);
      }
      vehiclesCtrl.updateStatus();
    }

    function applyLayerVisibility() {
      if (!map || !map.getLayer("plow-live")) return;
      const isLive = store.mode === "live";
      for (const id of LIVE_LAYERS)
        map.setLayoutProperty(id, "visibility", layerVis(isLive));
      map.setLayoutProperty(
        "plow-coverage-lines",
        "visibility",
        layerVis(!isLive && store.coverageStyle === "lines"),
      );
      map.setLayoutProperty(
        "plow-coverage-heat",
        "visibility",
        layerVis(!isLive && store.coverageStyle === "heatmap"),
      );
      roadsLayer?.setVisible(isLive);
      weatherLayer?.setVisible(isLive);
      streetsLayer?.setVisible(isLive);
      powerLayer?.setVisible(isLive);
      transitLayer?.setVisible(isLive);
      forecastLayer?.setVisible(isLive);
    }

    const searchMarker = new maplibregl.Marker({ color: "#60a5fa" });

    store.callbacks = {
      onPickAddress(r) {
        if (!map) return;
        searchMarker.setLngLat([r.lng, r.lat]).addTo(map);
        closePopovers();
        map.fire("movestart", { originalEvent: new Event("search") });
        map.flyTo({ center: [r.lng, r.lat], zoom: 16 });
      },
      onFlyToSource(src) {
        if (!map) return;
        closePopovers();
        map.flyTo({ center: src.center, zoom: src.zoom });
      },
      onFiltersChanged: () => applyFilters(),
      onModeChanged(next) {
        vehiclesCtrl.closeVehicle();
        applyLayerVisibility();
        if (next === "coverage") {
          store.setStatusText("Where plows have been");
          void coverageCtrl?.load();
        } else {
          coverageCtrl?.stopPlayback();
          vehiclesCtrl.updateStatus();
          void vehiclesCtrl.refreshRecentTrails();
        }
      },
      onShowPower() {
        if (phone.matches) store.setMenuOpen(false);
        powerLayer?.show();
      },
      onRadarChanged: (on) => weatherLayer?.setRadarEnabled(on),
      onAlertsChanged: (on) => weatherLayer?.setAlertsEnabled(on),
      onWindChanged: (on) => forecastLayer?.setWindEnabled(on),
      onSnowChanged: (on) => forecastLayer?.setSnowEnabled(on),
      onPowerChanged: (on) => powerLayer?.setEnabled(on),
      onRoadsChanged: (on) => roadsLayer?.setEnabled(on),
      onStreetsChanged: (on) => streetsLayer?.setStreetsEnabled(on),
      onStreetsColourChanged: (c) => streetsLayer?.setStreetsColour(c),
      onRemovalChanged: (on) => streetsLayer?.setRemovalEnabled(on),
      onTransitChanged: (on) => transitLayer?.setEnabled(on),
      onCoveragePresetChanged: (p) => coverageCtrl?.selectPreset(p),
      onCoverageCustomRangeChanged: (from, to) =>
        coverageCtrl?.applyCustomInputs(from, to),
      onCoverageStyleChanged: () => applyLayerVisibility(),
      onCoverageTogglePlay: () => coverageCtrl?.togglePlay(),
      onCoverageScrub: (v) => coverageCtrl?.scrub(v),
    };

    function onMapMount(container: HTMLElement, signal: AbortSignal) {
      const initStart = performance.now();
      const savedView = recallStorage<{
        center: [number, number];
        zoom: number;
      } | null>("plow:view", null);
      let m: maplibregl.Map;
      try {
        m = new maplibregl.Map({
          container,
          style: "https://tiles.openfreemap.org/styles/liberty",
          center: savedView?.center ?? [-52.71, 47.56],
          zoom: savedView?.zoom ?? 12,
          attributionControl: { compact: true },
        });
      } catch (err) {
        if (isWebGlContextError(err)) {
          mountWebGlFallback(container, "Where the Plow");
          return;
        }
        reportClientError(err, { component: "plow-map" });
        throw err;
      }
      map = m;
      const perfTracker = createRenderPerfTracker({
        engine: "maplibre",
        component: "plow-map",
        canvas: m.getCanvas(),
      });
      m.on("render", () => {
        perfTracker.recordFrame();
      });
      m.on("error", (event) => {
        const err: unknown = event?.error ?? event;
        if (err instanceof Error && err.name === "AbortError") return;
        const sourceId = (event as { sourceId?: unknown } | undefined)
          ?.sourceId;
        reportClientError(err, {
          component: "plow-map",
          source: typeof sourceId === "string" ? sourceId : undefined,
        });
      });
      coverageCtrl = createCoverageController(m, store, typeKey);

      m.addControl(
        new maplibregl.NavigationControl({ showCompass: false }),
        "bottom-left",
      );
      m.addControl(
        new maplibregl.GeolocateControl({
          positionOptions: { enableHighAccuracy: true },
          trackUserLocation: true,
        }),
        "bottom-left",
      );
      const overlays = mountOverlays(m);

      const syncReplayLink = () => {
        const b = m.getBounds();
        const bbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]
          .map((n) => n.toFixed(5))
          .join(",");
        store.setReplayBbox(bbox);
      };

      m.on("moveend", () => {
        const c = m.getCenter();
        rememberStorage("plow:view", {
          center: [c.lng, c.lat],
          zoom: m.getZoom(),
        });
        syncReplayLink();
        void vehiclesCtrl.refreshRecentTrails();
      });

      signal.addEventListener("abort", () => {
        perfTracker.dispose();
        m.remove();
      });

      m.once("idle", () => {
        if (!phone.matches) return;
        const attrib = container.getElementsByClassName(
          "maplibregl-compact-show",
        );
        for (const el of Array.from(attrib)) {
          el.classList.remove("maplibregl-compact-show");
          el.removeAttribute("open");
        }
      });

      m.on("load", () => {
        perfTracker.setInitMs(performance.now() - initStart);
        addPlowBaseSourcesAndLayers(
          m,
          store.sources,
          store.types,
          vehiclesCtrl.liveFeatures(),
        );

        const beforeOpen = () => {
          vehiclesCtrl.closeVehicle();
          closePopovers();
          closeLayerPopups();
        };
        const beforeId = "plow-coverage-lines";

        weatherLayer = installWeather(m, {
          beforeId,
          overlays,
          beforeOpen,
          radarEnabled: store.radarEnabled,
          alertsEnabled: store.alertsEnabled,
          onWeatherUpdate({ nowText, alertTypes }) {
            store.weatherNowText = nowText;
            store.activeAlertTypes = alertTypes;
            store.notify();
          },
        });
        forecastLayer = installForecast(m, {
          beforeId,
          windEnabled: store.windEnabled,
          snowEnabled: store.snowEnabled,
          onForecastUpdate({ windWhen, snowWhen, snowLegendUrl }) {
            store.windWhenText = windWhen;
            store.snowWhenText = snowWhen;
            store.snowLegendUrl = snowLegendUrl;
            store.notify();
          },
        });
        powerLayer = installPower(m, {
          beforeId,
          overlays,
          beforeOpen,
          enabled: store.powerEnabled,
          onSummary(text) {
            store.powerSummaryText = text;
            store.notify();
          },
          onEnable() {
            store.setPowerEnabled(true);
          },
        });
        transitLayer = installTransit(m, {
          beforeId,
          overlays,
          beforeOpen,
          enabled: store.transitEnabled,
          onSummary(text) {
            store.transitSummaryText = text;
            store.notify();
          },
        });
        streetsLayer = installStreets(m, {
          beforeId,
          overlays,
          beforeOpen,
          streetsEnabled: store.streetsEnabled,
          streetsColour: store.streetsColour,
          removalEnabled: store.removalEnabled,
          onRemovalUpdate({ hasNotices, whenText }) {
            store.removalHasNotices = hasNotices;
            store.removalWhenText = whenText;
            store.notify();
          },
        });
        roadsLayer = installRoads(m, {
          beforeId,
          overlays,
          beforeOpen,
          enabled: store.roadsEnabled,
          onUnavailable() {
            store.roadsAvailable = false;
            store.notify();
          },
        });
        installCameras(m, { beforeOpen: closePopovers, overlays });

        vehiclesCtrl.attachMap(m, overlays, signal, {
          closePopovers,
          closeLayerPopups,
        });

        syncReplayLink();
        void vehiclesCtrl.refreshRecentTrails();
        applyFilters();
        applyLayerVisibility();
      });
    }

    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key !== "Escape") return;
        closePopovers();
        vehiclesCtrl.closeVehicle();
        closeLayerPopups();
      },
      { signal: pageSignal },
    );

    return <PlowApp store={store} onMapMount={onMapMount} />;
  },
  { clear: true, flush: true },
);
