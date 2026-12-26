import { safeJsonForScript } from "@harrhy/orbit/std";
import { unsafeHTML } from "remix/component";
import { renderToString } from "remix/component/server";
import type { Row } from "../../fourm/types.ts";
import { content } from "../../fourm/rendering.ts";

function safeCss(raw: unknown): string {
  return String(raw ?? "").replace(/<\/style/gi, "<\\/style");
}
function encodeSlugPath(slug: string): string {
  return slug
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}
function assets(profile: Row) {
  return `${profile.custom_css ? `<style>${safeCss(profile.custom_css)}</style>` : ""}${profile.custom_html ?? ""}`;
}
export function rawMemberPage(
  record: Row,
  profile: Row,
  data?: Record<string, unknown>,
) {
  let html = content(
    String(record.content ?? ""),
    String(record.content_format),
  );
  if (data) {
    const snippet = `<script>window.__4ORM = ${safeJsonForScript(data)};</script>`;
    const head = ["<head>", "<HEAD>", "<head >"].find((tag) =>
      html.includes(tag),
    );
    const root = ["<html>", "<HTML>", "<html "].find((tag) =>
      html.includes(tag),
    );
    const index = head
      ? html.indexOf(head) + head.length
      : root
        ? html.indexOf(">", html.indexOf(root)) + 1
        : 0;
    html =
      html.slice(0, index) +
      (index ? "\n" : "") +
      snippet +
      "\n" +
      html.slice(index);
  }
  if (profile.custom_css)
    html += `\n<style>${safeCss(profile.custom_css)}</style>`;
  if (profile.custom_html) html += `\n${profile.custom_html}`;
  return html;
}
export interface MemberPageRenderOptions {
  mainOrigin?: string;
  onSubdomain?: boolean;
}

export async function profileBody(
  profile: Row,
  pages: Row[],
  options: MemberPageRenderOptions = {},
) {
  const rendered = unsafeHTML(
    content(String(profile.content ?? ""), String(profile.content_format)),
  );
  const encodedUser = encodeURIComponent(String(profile.username));
  const profileHref = options.onSubdomain ? "/" : `/u/${encodedUser}`;
  const lineageHref = options.mainOrigin
    ? `${options.mainOrigin}/lineage#user-${encodedUser}`
    : `/lineage#user-${encodedUser}`;
  const pageHref = (slug: unknown) => {
    const encodedSlug = encodeSlugPath(String(slug));
    return options.onSubdomain
      ? `/page/${encodedSlug}`
      : `/u/${encodedUser}/page/${encodedSlug}`;
  };

  if (profile.layout === "cssonly") return assets(profile);
  if (profile.layout === "simple")
    return (
      assets(profile) +
      (await renderToString(
        <div class="h-card">
          <a class="u-url" href={profileHref} rel="me" hidden />
          <span class="p-name" hidden>
            {profile.display_name}
          </span>
          <div class="e-note" innerHTML={rendered} />
        </div>,
      ))
    );
  const header = await renderToString(
    <section class="panel h-card">
      <h1 class="p-name">{profile.display_name}</h1>
      <a class="u-url" href={profileHref} rel="me" hidden />
      <div class="e-note" innerHTML={rendered} />
      <p>
        <a href={lineageHref}>view lineage</a>
      </p>
    </section>,
  );
  return (
    header +
    assets(profile) +
    (await renderToString(
      <section class="panel h-feed">
        <h2>pages</h2>
        <ul>
          {pages.length ? (
            pages.map((page) => (
              <li class="h-entry">
                <a class="u-url p-name" href={pageHref(page.slug)}>
                  {page.title}
                </a>
              </li>
            ))
          ) : (
            <li>no pages yet.</li>
          )}
        </ul>
      </section>,
    ))
  );
}
export async function pageBody(
  record: Row,
  profile: Row,
  options: MemberPageRenderOptions = {},
) {
  if (record.layout === "cssonly") return assets(profile);
  const rendered = unsafeHTML(
    content(String(record.content ?? ""), String(record.content_format)),
  );
  const encodedUser = encodeURIComponent(String(profile.username));
  const encodedSlug = encodeSlugPath(String(record.slug));
  const profileHref = options.onSubdomain ? "/" : `/u/${encodedUser}`;
  const pageHref = options.onSubdomain
    ? `/page/${encodedSlug}`
    : `/u/${encodedUser}/page/${encodedSlug}`;
  if (record.layout === "simple")
    return (
      assets(profile) +
      (await renderToString(
        <article class="h-entry">
          <span class="p-name" hidden>
            {record.title}
          </span>
          <a class="p-author h-card" href={profileHref} hidden>
            {profile.display_name}
          </a>
          <a class="u-url" href={pageHref} hidden />
          <div class="e-content" innerHTML={rendered} />
        </article>,
      ))
    );
  return (
    assets(profile) +
    (await renderToString(
      <article class="panel content-html h-entry">
        <h1 class="p-name">{record.title}</h1>
        <p class="muted">
          by{" "}
          <a class="p-author h-card" href={profileHref}>
            {profile.display_name}
          </a>
        </p>
        <a class="u-url" href={pageHref} hidden />
        <hr />
        <div class="e-content" innerHTML={rendered} />
      </article>,
    ))
  );
}
