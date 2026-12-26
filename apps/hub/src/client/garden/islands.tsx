import { clientEntry, css, ref, type Handle } from "remix/component";
import { attachMugToSlot, syncMugInSlot } from "./mug-engine.ts";

export const GARDEN_CLIENT_MODULE_URL = "/assets/garden-client.js";

export interface GardenMugProps {
  home: boolean;
}

export interface NowPlayingTrack {
  name: string;
  artist: string;
  album?: string;
  url: string;
  image?: string;
}

export interface NowPlayingProps {
  debug?: boolean;
  endpoint?: string;
  routeKey?: string;
}

const homeMugSlotStyles = css({
  display: "flex",
  justifyContent: "center",
  minHeight: "calc(180px + 8rem)",
  "& canvas": {
    display: "block",
    margin: "4rem 0",
  },
});

const headerMugInnerStyles = css({
  width: "100px",
  height: "50px",
  "& canvas": {
    display: "block",
    margin: 0,
  },
});

const nowPlayingWrapStyles = css({
  margin: "1.75rem 0",
  opacity: 1,
  transition: "opacity 0.5s ease-out",
  "@starting-style": {
    opacity: 0,
  },
  "@media (prefers-reduced-motion: reduce)": {
    transition: "none",
  },
});

const cardStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.75rem",
  padding: "0.5rem 0.75rem",
  border: "1px solid #cecdc3",
  borderRadius: "4px",
  fontSize: "0.88rem",
  lineHeight: 1.35,
});

const thumbStyles = css({
  borderRadius: "3px",
  objectFit: "cover",
  flexShrink: 0,
});

const bodyStyles = css({
  minWidth: 0,
});

const labelStyles = css({
  fontSize: "0.72rem",
  textTransform: "uppercase",
  letterSpacing: "0.06em",
  color: "#878580",
});

const linkStyles = css({
  color: "#da702c",
  fontWeight: 600,
  textDecoration: "none",
});

const artistStyles = css({
  color: "#6f6e69",
});

export function parseNowPlayingTrack(raw: unknown): NowPlayingTrack | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name.trim() : "";
  const artist = typeof record.artist === "string" ? record.artist.trim() : "";
  if (!name || !artist) return null;

  const url =
    typeof record.url === "string" &&
    (record.url.startsWith("https://") || record.url.startsWith("http://"))
      ? record.url
      : "https://www.last.fm/user/jackharrhy";
  const album =
    typeof record.album === "string" && record.album.trim()
      ? record.album.trim()
      : undefined;
  const image =
    typeof record.image === "string" &&
    (record.image.startsWith("https://") || record.image.startsWith("http://"))
      ? record.image
      : undefined;

  return { name, artist, album, url, image };
}

export function NowPlayingCard(handle: Handle<{ track: NowPlayingTrack }>) {
  return () => {
    const { track } = handle.props;
    return (
      <div mix={cardStyles}>
        {track.image && (
          <img
            src={track.image}
            alt=""
            width={44}
            height={44}
            mix={thumbStyles}
          />
        )}
        <div mix={bodyStyles}>
          <div mix={labelStyles}>Now playing</div>
          <a
            href={track.url}
            target="_blank"
            rel="noopener noreferrer"
            mix={linkStyles}
          >
            {track.name}
          </a>
          <span mix={artistStyles}>
            {" - "}
            {track.artist}
            {track.album ? ` · ${track.album}` : ""}
          </span>
        </div>
      </div>
    );
  };
}

export const GardenMug = clientEntry(
  `${GARDEN_CLIENT_MODULE_URL}#GardenMug`,
  function GardenMug(handle: Handle<GardenMugProps>) {
    let mountedSlot: HTMLElement | null = null;
    let appliedHome: boolean | undefined;

    return () => {
      const { home } = handle.props;

      if (mountedSlot && appliedHome !== home) {
        handle.queueTask(() => {
          if (!mountedSlot) return;
          appliedHome = home;
          syncMugInSlot(mountedSlot, home);
        });
      }

      return (
        <div
          data-mug-slot="true"
          data-mug-home={home ? "true" : "false"}
          mix={[
            home ? homeMugSlotStyles : headerMugInnerStyles,
            ref((slot, signal) => {
              mountedSlot = slot;
              appliedHome = handle.props.home;
              attachMugToSlot(slot, handle.props.home, signal);
              signal.addEventListener(
                "abort",
                () => {
                  if (mountedSlot === slot) {
                    mountedSlot = null;
                  }
                },
                { once: true },
              );
            }),
          ]}
        />
      );
    };
  },
);

export const NowPlaying = clientEntry(
  `${GARDEN_CLIENT_MODULE_URL}#NowPlaying`,
  function NowPlaying(handle: Handle<NowPlayingProps>) {
    let track: NowPlayingTrack | null = null;
    let loadedKey: string | undefined;

    return () => {
      const {
        debug = false,
        endpoint = "/tools/lastfm/now-playing",
        routeKey = "",
      } = handle.props;
      const requestKey = `${endpoint}?debug=${debug}#${routeKey}`;

      if (requestKey !== loadedKey) {
        handle.queueTask(async (signal) => {
          const url = debug
            ? `${endpoint}${endpoint.includes("?") ? "&" : "?"}debug`
            : endpoint;
          let nextTrack: NowPlayingTrack | null = null;
          try {
            const res = await fetch(url, {
              headers: { Accept: "application/json" },
              cache: "no-store",
              signal,
            });
            if (signal.aborted) return;
            if (res.ok && res.status !== 204) {
              const payload = (await res.json()) as { track?: unknown };
              if (signal.aborted) return;
              nextTrack = parseNowPlayingTrack(payload?.track);
            }
          } catch {
            if (signal.aborted) return;
            nextTrack = null;
          }

          loadedKey = requestKey;
          track = nextTrack;
          handle.update();
        });
      }

      if (!track) {
        return <div data-now-playing="true" />;
      }

      return (
        <div data-now-playing="true" mix={nowPlayingWrapStyles}>
          <NowPlayingCard track={track} />
        </div>
      );
    };
  },
);
