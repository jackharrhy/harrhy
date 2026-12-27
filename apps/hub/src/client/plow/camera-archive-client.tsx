/**
 * Client entrypoint for `/cameras/:id` — Riley-style coverage archive browser,
 * WebCodecs H.264/JPEG scrubber, and instant zero-reencode MP4 timelapse builder.
 */
import { readJsonScript } from "@harrhy/orbit/remix";
import { space } from "@harrhy/ui/spacing";
import { createRoot, css, type Handle } from "remix/component";
import {
  buildDayHourBuckets,
  buildMonthSummaries,
  localDayBounds,
  selectTimelapseFrames,
  type ArchiveFrameItem,
  type DailyCoverageRow,
  type TimelapseSamplingMode,
} from "./camera-coverage.ts";
import {
  ArchiveFrameStage,
  CoverageCalendar,
  DayHourGrid,
  TimelapsePanel,
} from "./camera-archive-views.tsx";
import { exportCameraTimelapse } from "./camera-timelapse.ts";

export interface CameraArchiveBoot {
  readonly id: string;
  readonly name: string;
  readonly provider: string;
  readonly days: readonly DailyCoverageRow[];
}

const layoutStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(1.5),
});

function CameraArchiveApp(handle: Handle<{ boot: CameraArchiveBoot }>) {
  const { boot } = handle.props;
  const months = buildMonthSummaries(boot.days);
  const latestDay = boot.days.at(-1)?.day_local ?? null;

  let selectedMonth = months[0]?.yearMonth ?? "";
  let selectedDay: string | null = latestDay;
  let selectedHour: number | null = null;
  let dayFrames: ArchiveFrameItem[] = [];
  let frameIndex = 0;
  let loadingDay = false;
  let playing = false;
  let playTimer: number | undefined;
  let fetchAbort: AbortController | null = null;

  // Timelapse controls
  let mode: TimelapseSamplingMode = "all";
  let everyN = 3;
  let targetHour = 12;
  let fps = 15;
  let exportBusy = false;
  let exportProgress: number | null = null;
  let exportStatus: string | null = null;

  function stopPlayback() {
    playing = false;
    if (playTimer !== undefined) {
      window.clearInterval(playTimer);
      playTimer = undefined;
    }
  }

  function visibleFrames(): ArchiveFrameItem[] {
    if (selectedHour === null) return dayFrames;
    const buckets = buildDayHourBuckets(dayFrames);
    return buckets[selectedHour]?.frames ?? [];
  }

  function startPlayback() {
    const list = visibleFrames();
    if (list.length < 2) return;
    playing = true;
    playTimer = window.setInterval(() => {
      const current = visibleFrames();
      if (current.length < 2) {
        stopPlayback();
        void handle.update();
        return;
      }
      frameIndex = (frameIndex + 1) % current.length;
      void handle.update();
    }, 350);
  }

  async function loadDay(dayLocal: string) {
    stopPlayback();
    selectedDay = dayLocal;
    selectedHour = null;
    loadingDay = true;
    dayFrames = [];
    frameIndex = 0;
    void handle.update();

    fetchAbort?.abort();
    const ac = new AbortController();
    fetchAbort = ac;

    try {
      const { since, until } = localDayBounds(dayLocal);
      const url = `/api/cameras/${encodeURIComponent(boot.id)}/frames?since=${since}&until=${until}&limit=1500`;
      const res = await fetch(url, { signal: ac.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { frames: ArchiveFrameItem[] };
      if (ac.signal.aborted) return;
      dayFrames = data.frames;
      frameIndex = Math.max(0, dayFrames.length - 1);
    } catch {
      if (!ac.signal.aborted) dayFrames = [];
    } finally {
      if (!ac.signal.aborted) {
        loadingDay = false;
        void handle.update();
      }
    }
  }

  handle.signal.addEventListener("abort", () => {
    stopPlayback();
    fetchAbort?.abort();
  });

  if (latestDay) {
    handle.queueTask(() => {
      void loadDay(latestDay);
    });
  }

  async function runExport() {
    const list = selectTimelapseFrames(visibleFrames(), mode, {
      everyN,
      targetHour,
    });
    exportBusy = true;
    exportStatus = null;
    exportProgress = 0;
    void handle.update();
    try {
      await exportCameraTimelapse(
        boot.id.replaceAll(":", "-"),
        list,
        fps,
        {
          onStatus(msg) {
            exportStatus = msg;
            void handle.update();
          },
          onProgress(prog) {
            exportProgress = prog;
            void handle.update();
          },
        },
        handle.signal,
      );
    } finally {
      exportBusy = false;
      void handle.update();
    }
  }

  return () => {
    const buckets = buildDayHourBuckets(dayFrames);
    const activeFrames = visibleFrames();
    const clampedIndex = Math.min(
      frameIndex,
      Math.max(0, activeFrames.length - 1),
    );
    const isH264 =
      activeFrames.length > 0 &&
      activeFrames.every((f) => f.content_type === "video/h264");

    return (
      <div mix={[layoutStyles]}>
        <ArchiveFrameStage
          cameraName={boot.name}
          frames={activeFrames}
          index={clampedIndex}
          playing={playing}
          loading={loadingDay}
          onSelectIndex={(idx) => {
            stopPlayback();
            frameIndex = idx;
            void handle.update();
          }}
          onTogglePlay={() => {
            if (playing) stopPlayback();
            else startPlayback();
            void handle.update();
          }}
        />

        {selectedDay ? (
          <DayHourGrid
            dayLocal={selectedDay}
            buckets={buckets}
            selectedHour={selectedHour}
            onSelectHour={(hour) => {
              stopPlayback();
              selectedHour = hour;
              frameIndex = 0;
              void handle.update();
            }}
          />
        ) : null}

        <CoverageCalendar
          months={months}
          selectedMonth={selectedMonth}
          selectedDay={selectedDay}
          onSelectMonth={(ym) => {
            selectedMonth = ym;
            void handle.update();
          }}
          onSelectDay={(day) => {
            void loadDay(day);
          }}
        />

        <TimelapsePanel
          isH264={isH264}
          availableCount={activeFrames.length}
          mode={mode}
          everyN={everyN}
          targetHour={targetHour}
          fps={fps}
          busy={exportBusy}
          progress={exportProgress}
          status={exportStatus}
          onChangeMode={(m) => {
            mode = m;
            void handle.update();
          }}
          onChangeEveryN={(n) => {
            everyN = n;
            void handle.update();
          }}
          onChangeTargetHour={(h) => {
            targetHour = h;
            void handle.update();
          }}
          onChangeFps={(nextFps) => {
            fps = nextFps;
            void handle.update();
          }}
          onExport={() => {
            void runExport();
          }}
        />
      </div>
    );
  };
}

const mount = document.getElementById("plow-camera-archive-root");
const boot = readJsonScript<CameraArchiveBoot>("camera-archive-boot");
if (mount && boot) {
  createRoot(mount).render(<CameraArchiveApp boot={boot} />);
}
