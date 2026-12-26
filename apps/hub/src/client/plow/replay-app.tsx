/** Declarative Remix 3 Replay Studio component mounting MapLibre via ref(...). */
import { copyTextToClipboard } from "@harrhy/ui/copy-button";
import { Button } from "@harrhy/ui/native";
import maplibregl from "maplibre-gl";
import { on, ref, type Handle } from "remix/component";
import type { PlowBbox } from "../../plow/coverage.ts";
import {
  parseReplayState,
  realTimeAt,
  replayFrameSize,
  serializeReplayState,
  videoTimeAt,
  type ReplayState,
} from "../../plow/replay.ts";
import {
  frameFooterStyles,
  frameStyles,
  stageBodyStyles,
  stageStyles,
  studioStyles,
  transportStyles,
} from "../../views/plow/replay.tsx";
import { compactStyles } from "../../views/plow/shell.tsx";
import { exportReplayMp4 } from "./replay-export.ts";
import {
  bboxPolygon,
  boxFrom,
  captureAndLoadReplay,
  drawReplayFrame,
  NL_TIME,
  type LoadedReplay,
} from "./replay-render.ts";
import { PRESET_OPTIONS, ReplaySidebar } from "./replay-sidebar.tsx";

function matchingPreset(since: number, until: number): number | null {
  const hours = Math.round((until - since) / 3_600_000);
  return PRESET_OPTIONS.some(([h]) => h === hours) ? hours : null;
}

export function ReplayStudio(handle: Handle) {
  let state: ReplayState = parseReplayState(
    new URLSearchParams(location.search),
    Date.now(),
  );
  let activePreset: number | null = matchingPreset(state.since, state.until);
  let drawMode = false;
  let areaOverride: string | null = null;
  let statusText = "";
  let previewVisible = false;
  let replay: LoadedReplay | null = null;
  let videoTime = 0;
  let playingFrame: number | null = null;
  let exporting = false;
  let exportProgress: number | null = null;
  let exportStatus = "";

  let stageBodyEl: HTMLElement | undefined;
  let frameEl: HTMLElement | undefined;
  let mapEl: HTMLElement | undefined;
  let footerEl: HTMLElement | undefined;
  let canvasEl: HTMLCanvasElement | undefined;
  let map: maplibregl.Map | null = null;

  handle.signal.addEventListener("abort", () => {
    if (playingFrame !== null) cancelAnimationFrame(playingFrame);
  });

  function layoutFrame() {
    if (!stageBodyEl || !frameEl || !mapEl || !footerEl) return;
    const size = replayFrameSize(state.aspect);
    frameEl.style.aspectRatio = `${size.width} / ${size.height}`;
    const stage = stageBodyEl.getBoundingClientRect();
    const scale = Math.min(
      (stage.width - 16) / size.width,
      (stage.height - 16) / size.height,
    );
    frameEl.style.width = `${Math.max(240, Math.floor(size.width * scale))}px`;
    mapEl.style.height = `${(size.mapHeight / size.height) * 100}%`;
    footerEl.style.height = `${(size.footer / size.height) * 100}%`;
    requestAnimationFrame(() => map?.resize());
  }

  function syncMapAreaPolygon(bbox: PlowBbox | null) {
    const src = map?.getSource("area") as maplibregl.GeoJSONSource | undefined;
    src?.setData({
      type: "FeatureCollection",
      features: bbox ? [bboxPolygon(bbox)] : [],
    });
  }

  function stopPlayback() {
    if (playingFrame !== null) cancelAnimationFrame(playingFrame);
    playingFrame = null;
  }

  function showPreview(visible: boolean) {
    previewVisible = visible;
    if (!visible) stopPlayback();
  }

  function invalidateReplay() {
    stopPlayback();
    if (replay) {
      replay = null;
      previewVisible = false;
      statusText = "Settings changed. Load the replay again.";
    }
  }

  function setDrawMode(active: boolean) {
    drawMode = active;
    if (map) {
      if (active) {
        showPreview(false);
        map.dragPan.disable();
        map.getCanvas().style.cursor = "crosshair";
      } else {
        map.dragPan.enable();
        map.getCanvas().style.cursor = "";
      }
    }
    void handle.update();
  }

  function setBbox(bbox: PlowBbox | null, fit = true) {
    state = { ...state, bbox };
    areaOverride = null;
    syncMapAreaPolygon(bbox);
    invalidateReplay();
    if (bbox && fit && map) {
      map.fitBounds([bbox.west, bbox.south, bbox.east, bbox.north], {
        padding: 32,
        duration: 600,
      });
    }
    void handle.update();
  }

  function seek(vt: number) {
    if (!replay || !canvasEl) return;
    videoTime = Math.min(Math.max(vt, 0), replay.state.lengthSec);
    drawReplayFrame(canvasEl.getContext("2d")!, replay, videoTime);
    void handle.update();
  }

  function play() {
    if (!replay) return;
    if (videoTime >= replay.state.lengthSec - 0.01) videoTime = 0;
    showPreview(true);
    const startedAt = performance.now() - videoTime * 1000;
    const tick = (now: number) => {
      if (!replay) {
        stopPlayback();
        void handle.update();
        return;
      }
      const nextTime = (now - startedAt) / 1000;
      if (nextTime >= replay.state.lengthSec) {
        stopPlayback();
        seek(replay.state.lengthSec);
        return;
      }
      playingFrame = requestAnimationFrame(tick);
      seek(nextTime);
    };
    playingFrame = requestAnimationFrame(tick);
    void handle.update();
  }

  async function loadReplay(autoplay = false) {
    if (!state.bbox) {
      statusText = "Draw an area first.";
      void handle.update();
      return;
    }
    if (!map || !mapEl || !canvasEl) return;
    const loading = { ...state };
    const size = replayFrameSize(loading.aspect);
    statusText = "Loading plow trails…";
    showPreview(false);
    void handle.update();

    try {
      const loaded = await captureAndLoadReplay(map, mapEl, loading);
      if (handle.signal.aborted) return;
      replay = loaded;
      canvasEl.width = size.width;
      canvasEl.height = size.height;
      previewVisible = true;
      exportStatus = "";
      history.replaceState(
        null,
        "",
        `/replay?${serializeReplayState(loading)}`,
      );
      statusText = loaded.visits.length
        ? `${loaded.visits.length} plow ${loaded.visits.length === 1 ? "visit" : "visits"} in this area.`
        : "No plows passed through this area in that window. Try a longer range or a bigger area.";
      seek(autoplay ? 0 : loading.lengthSec);
      if (autoplay) play();
    } catch (err) {
      if (handle.signal.aborted) return;
      statusText = `Couldn't load trails: ${(err as Error).message}`;
      void handle.update();
    }
  }

  function mountMap(container: HTMLElement, signal: AbortSignal) {
    mapEl = container;
    const m = new maplibregl.Map({
      container,
      style: "https://tiles.openfreemap.org/styles/liberty",
      center: [-52.71, 47.56],
      zoom: 12,
      attributionControl: { compact: true },
      canvasContextAttributes: { preserveDrawingBuffer: true },
    });
    map = m;
    m.addControl(
      new maplibregl.NavigationControl({ showCompass: false }),
      "top-left",
    );
    layoutFrame();

    let dragStart: {
      lngLat: maplibregl.LngLat;
      point: maplibregl.Point;
    } | null = null;

    const startDrag = (
      e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent,
    ) => {
      if (!drawMode) return;
      e.preventDefault();
      dragStart = { lngLat: e.lngLat, point: e.point };
    };
    const moveDrag = (
      e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent,
    ) => {
      if (!drawMode || !dragStart) return;
      syncMapAreaPolygon(boxFrom(dragStart.lngLat, e.lngLat));
    };
    const endDrag = (
      e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent,
    ) => {
      if (!drawMode || !dragStart) return;
      const moved = Math.hypot(
        e.point.x - dragStart.point.x,
        e.point.y - dragStart.point.y,
      );
      const bbox =
        moved < 8
          ? {
              west: e.lngLat.lng - 0.002,
              south: e.lngLat.lat - 0.00135,
              east: e.lngLat.lng + 0.002,
              north: e.lngLat.lat + 0.00135,
            }
          : boxFrom(dragStart.lngLat, e.lngLat);
      dragStart = null;
      setDrawMode(false);
      setBbox(bbox, moved < 8);
    };

    m.on("mousedown", startDrag);
    m.on("touchstart", startDrag);
    m.on("mousemove", moveDrag);
    m.on("touchmove", moveDrag);
    m.on("mouseup", endDrag);
    m.on("touchend", endDrag);

    m.on("load", () => {
      m.addSource("area", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      m.addLayer({
        id: "area-fill",
        type: "fill",
        source: "area",
        paint: { "fill-color": "#60a5fa", "fill-opacity": 0.12 },
      });
      m.addLayer({
        id: "area-line",
        type: "line",
        source: "area",
        paint: {
          "line-color": "#60a5fa",
          "line-width": 2,
          "line-dasharray": [2, 1],
        },
      });
      syncMapAreaPolygon(state.bbox);
      if (state.bbox) {
        m.fitBounds(
          [
            state.bbox.west,
            state.bbox.south,
            state.bbox.east,
            state.bbox.north,
          ],
          { padding: 32, duration: 0 },
        );
        void loadReplay(true);
      }
    });

    signal.addEventListener("abort", () => {
      m.remove();
      map = null;
    });
  }

  async function handleExport() {
    if (!replay || exporting) return;
    exporting = true;
    stopPlayback();
    void handle.update();
    await exportReplayMp4(replay, {
      onStatus(msg) {
        exportStatus = msg;
        void handle.update();
      },
      onProgress(progress, vt) {
        exportProgress = progress;
        if (vt !== undefined) seek(vt);
        else void handle.update();
      },
    });
    exporting = false;
    void handle.update();
  }

  async function handleCopyShareLink() {
    if (!replay) return;
    const url = `${location.origin}/replay?${serializeReplayState(replay.state)}`;
    exportStatus = (await copyTextToClipboard(url))
      ? "Link copied. It rebuilds this replay for anyone."
      : url;
    void handle.update();
  }

  return () => {
    const scrubValue = replay
      ? Math.round((videoTime / replay.state.lengthSec) * 1000)
      : 0;
    const timeLabel = replay
      ? `${NL_TIME.format(realTimeAt(replay.timeline, videoTime))} · ${videoTime.toFixed(1)}s / ${replay.state.lengthSec}s`
      : "—";

    return (
      <div mix={[studioStyles]}>
        <section mix={[stageStyles]} aria-label="Replay preview">
          <div
            mix={[
              stageBodyStyles,
              ref((node, signal) => {
                stageBodyEl = node;
                const observer = new ResizeObserver(() => layoutFrame());
                observer.observe(node);
                signal.addEventListener("abort", () => observer.disconnect());
              }),
            ]}
          >
            <div
              id="replay-frame"
              mix={[
                frameStyles,
                ref((node) => {
                  frameEl = node;
                }),
              ]}
            >
              <div id="replay-map" mix={ref(mountMap)} />
              <div
                id="replay-frame-footer"
                mix={[
                  frameFooterStyles,
                  ref((node) => {
                    footerEl = node;
                  }),
                ]}
              >
                Draw an area, pick a time range, then load the replay.
              </div>
              <canvas
                id="replay-canvas"
                hidden={!previewVisible}
                mix={ref((node) => {
                  canvasEl = node;
                })}
              />
            </div>
          </div>
          <div mix={[compactStyles, transportStyles]}>
            <Button
              id="replay-play"
              type="button"
              variant="primary"
              disabled={!replay}
              mix={on("click", () => {
                if (playingFrame === null) play();
                else {
                  stopPlayback();
                  void handle.update();
                }
              })}
            >
              {playingFrame !== null ? "Pause" : "Play"}
            </Button>
            <input
              id="replay-scrub"
              type="range"
              min="0"
              max="1000"
              step="1"
              value={String(scrubValue)}
              disabled={!replay}
              aria-label="Replay position"
              mix={on("input", (event) => {
                if (!replay) return;
                stopPlayback();
                showPreview(true);
                seek(
                  (Number(event.currentTarget.value) / 1000) *
                    replay.state.lengthSec,
                );
              })}
            />
            <span data-time id="replay-time">
              {timeLabel}
            </span>
          </div>
        </section>

        <ReplaySidebar
          state={state}
          activePreset={activePreset}
          drawMode={drawMode}
          areaOverride={areaOverride}
          statusText={statusText}
          hasReplay={replay !== null}
          visits={replay?.visits ?? []}
          exporting={exporting}
          exportProgress={exportProgress}
          exportStatus={exportStatus}
          onPickAddress={(r) => {
            showPreview(false);
            map?.flyTo({ center: [r.lng, r.lat], zoom: 16 });
            areaOverride = `Found ${r.label}. Drag to draw the area, or tap once.`;
            setDrawMode(true);
          }}
          onToggleDraw={() => setDrawMode(!drawMode)}
          onUseView={() => {
            if (!map) return;
            const b = map.getBounds();
            setBbox(
              {
                west: b.getWest(),
                south: b.getSouth(),
                east: b.getEast(),
                north: b.getNorth(),
              },
              false,
            );
          }}
          onSelectPreset={(hours) => {
            const now = Date.now();
            state = { ...state, until: now, since: now - hours * 3_600_000 };
            activePreset = hours;
            invalidateReplay();
            void handle.update();
          }}
          onChangeRange={(sinceStr, untilStr) => {
            const since = Date.parse(sinceStr);
            const until = Date.parse(untilStr);
            if (
              Number.isFinite(since) &&
              Number.isFinite(until) &&
              since < until
            ) {
              state = { ...state, since, until: Math.min(until, Date.now()) };
              activePreset = null;
              invalidateReplay();
              void handle.update();
            }
          }}
          onSelectLength={(lengthSec) => {
            state = { ...state, lengthSec };
            invalidateReplay();
            void handle.update();
          }}
          onSelectAspect={(aspect) => {
            state = { ...state, aspect };
            layoutFrame();
            invalidateReplay();
            void handle.update();
          }}
          onSelectPacing={(pacing) => {
            state = { ...state, pacing };
            invalidateReplay();
            void handle.update();
          }}
          onLoadReplay={() => {
            setDrawMode(false);
            void loadReplay(true);
          }}
          onSelectVisit={(v) => {
            if (!replay) return;
            stopPlayback();
            seek(Math.max(0, videoTimeAt(replay.timeline, v.start) - 0.5));
          }}
          onExport={() => void handleExport()}
          onCopyShareLink={() => void handleCopyShareLink()}
        />
      </div>
    );
  };
}
