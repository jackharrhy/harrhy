import type { Handle } from "remix/component";
import {
  encodeProseAssetSrc,
  sanitizeProseLinkHref,
} from "@harrhy/prose/markdown";

export interface CameraRenderContext {
  routeId: string;
}

export interface CameraMediaDetail {
  key: string;
  src: string;
  alt: string;
  exif?: string;
  width?: number;
  height?: number;
}

function parsePositiveInt(raw?: string): number | undefined {
  if (!raw) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
}

function detailHref(routeId: string, key?: string): string | undefined {
  const cleanKey = (key ?? "").trim().replace(/^\/+|\/+$/g, "");
  if (!cleanKey) return undefined;
  const cleanRoute = routeId.replace(/^\/+|\/+$/g, "");
  if (!cleanRoute || cleanRoute === "home") return `/${cleanKey}`;
  return `/${cleanRoute}/${cleanKey}`;
}

function safeSrc(raw?: string): string {
  return encodeProseAssetSrc((raw ?? "").trim());
}

export function CameraPhotoPublic(
  handle: Handle<{
    props: Record<string, string>;
    ctx: CameraRenderContext;
  }>,
) {
  return () => {
    const { props, ctx } = handle.props;
    const src = safeSrc(props.small || props.full || props.src);
    if (!src) return null;
    const alt = props.alt || props.key || "";
    const variant = (props.variant ?? "default").trim();
    const width = parsePositiveInt(props.w);
    const height = parsePositiveInt(props.h);
    const href = detailHref(ctx.routeId, props.key);
    const img = (
      <img
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        className="clickable-image"
        width={width}
        height={height}
      />
    );
    const wrapped = href ? (
      <a href={href} data-gallery-image="">
        {img}
      </a>
    ) : (
      img
    );

    if (variant === "dino" || variant === "stickers") {
      return <div className={`camera-insert ${variant}`}>{wrapped}</div>;
    }

    if (variant === "sparkles") {
      return (
        <div className="camera-section sparkles">
          <p aria-hidden="true">✨</p>
          {wrapped}
          <p aria-hidden="true">✨</p>
        </div>
      );
    }

    if (variant === "wellness") {
      const downloadUrl = safeSrc(props.downloadUrl);
      const downloadName = props.downloadName || "wallpaper.png";
      const downloadLabel = props.downloadLabel || "download desktop wallpaper";
      return (
        <div className="camera-section wellness">
          {wrapped}
          {downloadUrl ? (
            <a
              className="camera-download-btn"
              href={downloadUrl}
              download={downloadName}
            >
              {downloadLabel}
            </a>
          ) : null}
        </div>
      );
    }

    const sectionClass =
      variant === "zombie" || variant === "trading"
        ? `camera-section ${variant}`
        : "camera-section";
    return <div className={sectionClass}>{wrapped}</div>;
  };
}

export function CameraPairPublic(
  handle: Handle<{
    props: Record<string, string>;
    ctx: CameraRenderContext;
  }>,
) {
  return () => {
    const { props, ctx } = handle.props;
    const leftSrc = safeSrc(props.leftSmall || props.leftFull);
    const rightSrc = safeSrc(props.rightSmall || props.rightFull);
    if (!leftSrc && !rightSrc) return null;
    const variant = (props.variant ?? "").trim();
    const sectionClass = variant
      ? `camera-section double ${variant}`
      : "camera-section double";

    const renderSide = (
      src: string,
      key: string | undefined,
      alt: string | undefined,
      w: string | undefined,
      h: string | undefined,
      imgClass: string | undefined,
    ) => {
      if (!src) return null;
      const href = detailHref(ctx.routeId, key);
      const img = (
        <img
          src={src}
          alt={alt || key || ""}
          loading="lazy"
          decoding="async"
          className={
            imgClass ? `${imgClass} clickable-image` : "clickable-image"
          }
          width={parsePositiveInt(w)}
          height={parsePositiveInt(h)}
        />
      );
      return href ? (
        <a href={href} data-gallery-image="">
          {img}
        </a>
      ) : (
        img
      );
    };

    return (
      <div className={sectionClass}>
        <div>
          {renderSide(
            leftSrc,
            props.leftKey,
            props.leftAlt,
            props.leftW,
            props.leftH,
            props.leftClass,
          )}
          {renderSide(
            rightSrc,
            props.rightKey,
            props.rightAlt,
            props.rightW,
            props.rightH,
            props.rightClass,
          )}
        </div>
      </div>
    );
  };
}

export function CameraCardPublic(
  handle: Handle<{
    props: Record<string, string>;
    ctx: CameraRenderContext;
  }>,
) {
  return () => {
    const { props, ctx } = handle.props;
    const src = safeSrc(props.src);
    if (!src) return null;
    const detail = detailHref(ctx.routeId, props.key);
    const linkHref = sanitizeProseLinkHref(props.href ?? "");
    const label = (props.label ?? "").trim();
    const img = (
      <img
        src={src}
        alt={props.alt || props.key || label}
        loading="lazy"
        decoding="async"
        className="clickable-image"
        width={parsePositiveInt(props.w)}
        height={parsePositiveInt(props.h)}
      />
    );
    return (
      <div className="camera-card">
        {detail ? (
          <a href={detail} data-gallery-image="">
            {img}
          </a>
        ) : (
          img
        )}
        {linkHref && label ? (
          <a href={linkHref} target="_blank" rel="noopener noreferrer">
            <p>📷 {label}</p>
          </a>
        ) : label ? (
          <p>📷 {label}</p>
        ) : null}
      </div>
    );
  };
}

export function CameraBannerPublic(
  handle: Handle<{
    props: Record<string, string>;
    ctx: CameraRenderContext;
  }>,
) {
  return () => {
    const { props, ctx } = handle.props;
    const variant = (props.variant ?? "demo-night-header").trim();

    if (variant === "headstone") {
      return (
        <div className="camera-banner-headstone" aria-hidden="true">
          <p>{props.title || "🪦"}</p>
        </div>
      );
    }

    if (variant === "demo-night-header") {
      const linkHref = sanitizeProseLinkHref(props.linkHref ?? "");
      return (
        <header className="camera-banner-demo-night-header">
          {props.title ? <h1>{props.title}</h1> : null}
          {props.definition ? (
            <p className="definition">{props.definition}</p>
          ) : null}
          {props.body ? <p>{props.body}</p> : null}
          {linkHref ? (
            <p>
              {props.linkPrefix ? `${props.linkPrefix} ` : ""}
              <a href={linkHref} target="_blank" rel="noopener noreferrer">
                {props.linkLabel || linkHref}
              </a>
            </p>
          ) : null}
        </header>
      );
    }

    if (variant === "demo-night-notice") {
      return (
        <div className="camera-banner-demo-night-notice">
          {props.title ? <p>{props.title}</p> : null}
          {props.body ? <p>{props.body}</p> : null}
        </div>
      );
    }

    if (variant === "fly-fest-header") {
      const src = safeSrc(props.small || props.full || props.src);
      const detail = detailHref(ctx.routeId, props.key);
      const linkHref = sanitizeProseLinkHref(props.linkHref ?? "");
      const img = src ? (
        <img
          src={src}
          alt={props.alt || props.title || "Gallery poster"}
          loading="lazy"
          decoding="async"
          className="clickable-image"
          width={parsePositiveInt(props.w)}
          height={parsePositiveInt(props.h)}
        />
      ) : null;
      return (
        <header className="camera-banner-fly-fest-header">
          {img ? (
            detail ? (
              <a href={detail} data-gallery-image="">
                {img}
              </a>
            ) : (
              img
            )
          ) : null}
          {props.body || linkHref ? (
            <p>
              {props.body ? `${props.body} ` : ""}
              {linkHref ? (
                <a href={linkHref} target="_blank" rel="noopener noreferrer">
                  {props.linkLabel || linkHref}
                </a>
              ) : null}
            </p>
          ) : null}
        </header>
      );
    }

    if (variant === "fly-fest-notice") {
      const label = props.title || "NOTICE!";
      return (
        <div className="camera-banner-fly-fest-notice">
          <p>{label}</p>
          <div>
            {props.body ? <p>{props.body}</p> : null}
            {props.body2 ? <p>{props.body2}</p> : null}
          </div>
          <p>{label}</p>
        </div>
      );
    }

    return null;
  };
}

/**
 * Scan a gallery page's markdown ` ```component ` blocks for a matching media key
 * so `/<gallery>/<key>` can render the pure-black darkroom view without a separate JSON index.
 */
export function findCameraMediaInMarkdown(
  markdown: string,
  targetKey: string,
): CameraMediaDetail | null {
  const needle = targetKey.trim().toLowerCase();
  if (!needle) return null;
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length) {
    const fence = /^\s*```([^\s`]*)\s*$/.exec(lines[i]!);
    if (!fence) {
      i += 1;
      continue;
    }
    const lang = (fence[1] ?? "").toLowerCase();
    const block: string[] = [];
    i += 1;
    while (i < lines.length && !/^\s*```\s*$/.test(lines[i]!)) {
      block.push(lines[i]!);
      i += 1;
    }
    if (i < lines.length) i += 1;
    if (lang !== "component" || block.length === 0) continue;

    const nonEmpty = block.map((l) => l.trim()).filter(Boolean);
    if (nonEmpty.length === 0) continue;
    const name = nonEmpty[0]!;
    const props: Record<string, string> = {};
    for (const line of nonEmpty.slice(1)) {
      const colon = line.indexOf(":");
      if (colon > 0) {
        props[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
      }
    }

    if (name === "CameraPhoto" || name === "CameraBanner") {
      const key = (props.key ?? "").trim();
      if (key.toLowerCase() === needle) {
        const src = safeSrc(props.full || props.small || props.src);
        if (!src) return null;
        return {
          key,
          src,
          alt: props.alt || key,
          exif: props.exif || undefined,
          width: parsePositiveInt(props.fullW || props.w),
          height: parsePositiveInt(props.fullH || props.h),
        };
      }
    } else if (name === "CameraCard") {
      const key = (props.key ?? "").trim();
      if (key.toLowerCase() === needle) {
        const src = safeSrc(props.full || props.src);
        if (!src) return null;
        return {
          key,
          src,
          alt: props.alt || props.label || key,
          width: parsePositiveInt(props.fullW || props.w),
          height: parsePositiveInt(props.fullH || props.h),
        };
      }
    } else if (name === "CameraPair") {
      if ((props.leftKey ?? "").trim().toLowerCase() === needle) {
        const src = safeSrc(props.leftFull || props.leftSmall);
        if (!src) return null;
        return {
          key: props.leftKey!.trim(),
          src,
          alt: props.leftAlt || props.leftKey!.trim(),
          exif: props.leftExif || undefined,
          width: parsePositiveInt(props.leftFullW || props.leftW),
          height: parsePositiveInt(props.leftFullH || props.leftH),
        };
      }
      if ((props.rightKey ?? "").trim().toLowerCase() === needle) {
        const src = safeSrc(props.rightFull || props.rightSmall);
        if (!src) return null;
        return {
          key: props.rightKey!.trim(),
          src,
          alt: props.rightAlt || props.rightKey!.trim(),
          exif: props.rightExif || undefined,
          width: parsePositiveInt(props.rightFullW || props.rightW),
          height: parsePositiveInt(props.rightFullH || props.rightH),
        };
      }
    }
  }
  return null;
}
