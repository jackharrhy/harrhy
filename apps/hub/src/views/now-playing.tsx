import { css } from "remix/component";
import { renderToString } from "remix/component/server";

export interface NowPlayingTrack {
  name: string;
  artist: string;
  album?: string;
  url: string;
  image?: string;
}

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

export async function renderNowPlayingFragment(
  track: NowPlayingTrack,
): Promise<Response> {
  const html = await renderToString(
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
      <div mix={css({ minWidth: 0 })}>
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
    </div>,
  );
  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
