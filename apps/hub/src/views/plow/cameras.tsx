import { JsonScript } from "@harrhy/orbit/remix";
import { Badge, Panel } from "@harrhy/ui/native";
import { space } from "@harrhy/ui/spacing";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import { CAMERA_TIMEZONE, cameraCredit } from "../../feeds/cameras.ts";
import type {
  CameraCoverageDetail,
  CameraSummaryRow,
} from "../../orbs/cameras/store.ts";
import { plowRoutes } from "../../plow/routes.ts";
import { PlowShell, SITE_TITLE } from "./shell.tsx";

const DATE_FMT = new Intl.DateTimeFormat("en-CA", {
  timeZone: CAMERA_TIMEZONE,
  year: "numeric",
  month: "short",
  day: "numeric",
});

const wrapStyles = css({
  width: "min(68rem, 100%)",
  margin: "0 auto",
  padding: `${space(3)} ${space(2)} ${space(5)}`,
  boxSizing: "border-box",
  "& header.page-head": {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "flex-end",
    flexWrap: "wrap",
    gap: space(1),
    marginBottom: space(2),
  },
  "& header.page-head h1": {
    margin: 0,
    fontSize: "1.5rem",
  },
  "& header.page-head p": {
    margin: `${space(0.375)} 0 0`,
    color: tokens.muted,
    fontSize: "0.875rem",
  },
  "& a": {
    color: tokens.accent,
  },
});

const filterBarStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: space(0.5),
  marginBottom: space(2),
  "& a": {
    textDecoration: "none",
    padding: `${space(0.375)} ${space(0.875)}`,
    borderRadius: tokens.control.radius,
    border: `1px solid ${tokens.border}`,
    background: tokens.surface,
    color: tokens.ink,
    fontSize: "0.8125rem",
  },
  "& a[aria-current='page']": {
    background: tokens.selectedSurface,
    color: tokens.selectedInk,
    borderColor: tokens.accent,
    fontWeight: 600,
  },
});

const gridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(17.5rem, 1fr))",
  gap: space(1),
  marginBottom: space(2.5),
});

const cardLinkStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(0.5),
  textDecoration: "none",
  color: "inherit",
  padding: space(1.25),
  borderRadius: tokens.control.radius,
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  transition: "border-color 120ms ease",
  "&:hover": {
    borderColor: tokens.accent,
  },
  "& .card-top": {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: space(0.5),
  },
  "& h3": {
    margin: 0,
    fontSize: "0.9375rem",
    color: tokens.ink,
  },
  "& .card-meta": {
    fontSize: "0.75rem",
    color: tokens.muted,
    fontVariantNumeric: "tabular-nums",
  },
});

const statsRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: space(1),
  marginBottom: space(1.5),
  "& .stat": {
    padding: `${space(0.75)} ${space(1.25)}`,
    border: `1px solid ${tokens.border}`,
    borderRadius: tokens.control.radius,
    background: tokens.surface,
    fontVariantNumeric: "tabular-nums",
  },
  "& .stat small": {
    display: "block",
    fontSize: "0.7rem",
    textTransform: "uppercase",
    letterSpacing: "0.05em",
    color: tokens.muted,
  },
  "& .stat strong": {
    fontSize: "1.125rem",
  },
});

const PROVIDER_LABELS: Record<string, string> = {
  ntv: "NTV Webcams",
  city: "City of St. John's",
  gov_nl: "511 NL",
};

function CameraCard(handle: Handle<{ cam: CameraSummaryRow }>) {
  return () => {
    const { cam } = handle.props;
    return (
      <a
        href={plowRoutes.cameraArchive.href({ id: cam.camera_id })}
        mix={[cardLinkStyles]}
      >
        <div class="card-top">
          <h3>{cam.camera_name}</h3>
          <Badge>{PROVIDER_LABELS[cam.provider] ?? cam.provider}</Badge>
        </div>
        {cam.roadway ? <div class="card-meta">{cam.roadway}</div> : null}
        <div class="card-meta">
          {cam.total_frames > 0
            ? `${cam.total_frames.toLocaleString()} frames · ${cam.coverage_days} day${cam.coverage_days === 1 ? "" : "s"}`
            : cam.archive_enabled
              ? "Waiting for first archived frame"
              : "Live only (not archived)"}
        </div>
        {cam.first_frame_at && cam.last_frame_at ? (
          <div class="card-meta">
            {DATE_FMT.format(cam.first_frame_at)} –{" "}
            {DATE_FMT.format(cam.last_frame_at)}
          </div>
        ) : null}
      </a>
    );
  };
}

export function PlowCamerasPage(
  handle: Handle<{
    cameras: readonly CameraSummaryRow[];
    providerFilter: string | null;
  }>,
) {
  return () => {
    const { cameras, providerFilter } = handle.props;
    const filtered = providerFilter
      ? cameras.filter((c) => c.provider === providerFilter)
      : cameras;
    const active = filtered.filter((c) => c.camera_state !== "offline");
    const historical = filtered.filter((c) => c.camera_state === "offline");

    const filterLinks: readonly [string | null, string][] = [
      [null, `All (${cameras.length})`],
      ["ntv", `NTV (${cameras.filter((c) => c.provider === "ntv").length})`],
      ["city", `City (${cameras.filter((c) => c.provider === "city").length})`],
      [
        "gov_nl",
        `511 NL (${cameras.filter((c) => c.provider === "gov_nl").length})`,
      ],
    ];

    return (
      <PlowShell title={`Camera archive · ${SITE_TITLE}`}>
        <main mix={[wrapStyles]}>
          <header class="page-head">
            <div>
              <h1>Camera Archive</h1>
              <p>
                Archived NTV H.264 keyframes and 511 NL / City of St. John's
                highway snapshots with daily coverage calendars and instant MP4
                timelapses.
              </p>
            </div>
            <a href={plowRoutes.home.href()}>← Back to live map</a>
          </header>

          <nav mix={[filterBarStyles]} aria-label="Filter by provider">
            {filterLinks.map(([key, label]) => (
              <a
                key={key ?? "all"}
                href={
                  key
                    ? plowRoutes.cameras.href(undefined, {
                        searchParams: { provider: key },
                      })
                    : plowRoutes.cameras.href()
                }
                aria-current={providerFilter === key ? "page" : undefined}
              >
                {label}
              </a>
            ))}
          </nav>

          <section aria-labelledby="active-cams-heading">
            <h2
              id="active-cams-heading"
              style={{ fontSize: "1rem", margin: `0 0 ${space(0.75)}` }}
            >
              Active cameras ({active.length})
            </h2>
            {active.length > 0 ? (
              <div mix={[gridStyles]}>
                {active.map((cam) => (
                  <CameraCard key={cam.camera_id} cam={cam} />
                ))}
              </div>
            ) : (
              <Panel>
                <p style={{ margin: 0, color: tokens.muted }}>
                  No active cameras match this filter.
                </p>
              </Panel>
            )}
          </section>

          {historical.length > 0 ? (
            <section aria-labelledby="historical-cams-heading">
              <h2
                id="historical-cams-heading"
                style={{ fontSize: "1rem", margin: `0 0 ${space(0.75)}` }}
              >
                Offline / Historical ({historical.length})
              </h2>
              <div mix={[gridStyles]}>
                {historical.map((cam) => (
                  <CameraCard key={cam.camera_id} cam={cam} />
                ))}
              </div>
            </section>
          ) : null}
        </main>
      </PlowShell>
    );
  };
}

export function PlowCameraDetailPage(
  handle: Handle<{ coverage: CameraCoverageDetail }>,
) {
  return () => {
    const { coverage } = handle.props;
    const { camera } = coverage;
    const credit = cameraCredit(camera.provider);

    return (
      <PlowShell
        title={`${camera.camera_name} · Camera archive · ${SITE_TITLE}`}
      >
        <main mix={[wrapStyles]}>
          <header class="page-head">
            <div>
              <h1>{camera.camera_name}</h1>
              <p>
                {credit}
                {camera.roadway ? ` · ${camera.roadway}` : ""}
                {camera.view_note ? ` · ${camera.view_note}` : ""} · State:{" "}
                <strong>{camera.camera_state}</strong>
              </p>
            </div>
            <div style={{ display: "flex", gap: space(1) }}>
              <a href={plowRoutes.cameras.href()}>← All cameras</a>
              <a href={plowRoutes.home.href()}>Live map</a>
            </div>
          </header>

          <div mix={[statsRowStyles]}>
            <div class="stat">
              <small>Archived frames</small>
              <strong>{coverage.total_frames.toLocaleString()}</strong>
            </div>
            <div class="stat">
              <small>Days covered</small>
              <strong>{coverage.days.length}</strong>
            </div>
            <div class="stat">
              <small>Plow sightings</small>
              <strong>{coverage.total_plow_frames.toLocaleString()}</strong>
            </div>
            <div class="stat">
              <small>Archive span</small>
              <strong>
                {coverage.first_frame_at && coverage.last_frame_at
                  ? `${DATE_FMT.format(coverage.first_frame_at)} – ${DATE_FMT.format(coverage.last_frame_at)}`
                  : "None yet"}
              </strong>
            </div>
          </div>

          <div id="plow-camera-archive-root">
            <Panel>
              <p style={{ margin: 0, color: tokens.muted }}>
                Loading interactive archive viewer…
              </p>
            </Panel>
          </div>

          <JsonScript
            id="camera-archive-boot"
            data={{
              id: camera.camera_id,
              name: camera.camera_name,
              provider: camera.provider,
              days: coverage.days,
            }}
          />
          <script type="module" src="/assets/plow-camera-archive-client.js" />
        </main>
      </PlowShell>
    );
  };
}
