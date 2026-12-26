import { parseHttpUrl } from "@harrhy/orbit/std";
import { css, type Handle } from "remix/component";
import { parseYouTubeInput } from "../shared/sites.ts";

const embedBoxStyles = css({
  margin: "1.25rem 0",
  "& iframe": {
    width: "100%",
    minHeight: "18rem",
    border: "1px solid currentColor",
    borderRadius: "4px",
  },
  "& .embed-title": {
    fontWeight: 600,
    marginBottom: "0.35rem",
  },
  "& .embed-credit": {
    fontSize: "0.84rem",
    opacity: 0.78,
    marginTop: "0.3rem",
  },
});

export function CoreMediaComponent(
  handle: Handle<{ name: string; props: Record<string, string> }>,
) {
  return () => {
    const { name, props } = handle.props;
    if (name === "YouTube") {
      const yt = parseYouTubeInput(props.id || props.url);
      if (!yt) return null;
      const startSec = props.start ? Number(props.start) : yt.start;
      const embedSrc =
        startSec && Number.isFinite(startSec) && startSec > 0
          ? `https://www.youtube-nocookie.com/embed/${yt.id}?start=${Math.floor(startSec)}`
          : yt.embedUrl;
      const customTitle =
        props.title &&
        props.title.trim().toLowerCase() !== "youtube video player"
          ? props.title
          : "";
      return (
        <figure mix={embedBoxStyles}>
          {customTitle && <div className="embed-title">{customTitle}</div>}
          <iframe
            src={embedSrc}
            title={customTitle || "YouTube video"}
            loading="lazy"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            style={{ aspectRatio: "16 / 9", height: "auto" }}
          />
          {props.credit && (
            <figcaption className="embed-credit">{props.credit}</figcaption>
          )}
        </figure>
      );
    }

    if (name === "AudioEmbed") {
      const url = props.url ?? "";
      if (!url) return null;
      const yt = parseYouTubeInput(url);
      if (yt) {
        return (
          <CoreMediaComponent
            name="YouTube"
            props={{
              id: yt.id,
              start: yt.start ? String(yt.start) : "",
              title: props.title ?? "",
              credit: props.credit ?? "",
            }}
          />
        );
      }
      const parsed = parseHttpUrl(url);
      if (parsed?.protocol !== "https:") return null;
      return (
        <div mix={embedBoxStyles}>
          {props.title && <div className="embed-title">{props.title}</div>}
          <iframe
            src={parsed.href}
            title={props.title || "Embedded media"}
            loading="lazy"
            allow="autoplay; encrypted-media; fullscreen"
          />
          {props.credit && <div className="embed-credit">{props.credit}</div>}
        </div>
      );
    }

    return null;
  };
}
