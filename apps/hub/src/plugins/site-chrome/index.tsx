import { Badge, Inline, Notice, Stack, Text } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { defineSitePlugin } from "@harrhy/teacms/plugins";
import { css, unsafeHTML } from "remix/component";
import { getSiteKit, type SiteChrome } from "../../shared/sites.ts";
import { renderHtml } from "../../views/html.ts";
import { AndrewChromeEditor } from "./andrew-editor.tsx";
import { LukeChromeEditor } from "./luke-editor.tsx";

const splitWorkspaceStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(21rem, 29rem) minmax(0, 1fr)",
  gap: "1rem",
  alignItems: "start",
  "@media (max-width: 68rem)": {
    gridTemplateColumns: "1fr",
  },
});

const previewStageStyles = css({
  position: "sticky",
  top: "0.5rem",
  border: `1px solid ${tokens.border}`,
  borderRadius: "8px",
  overflow: "hidden",
  boxShadow: tokens.overlayShadow,
  "& .preview-bar": {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "0.45rem 0.75rem",
    fontSize: "0.76rem",
    fontFamily: tokens.font.mono,
    color: tokens.muted,
    background: tokens.surface,
    borderBottom: `1px solid ${tokens.border}`,
  },
  "& .preview-viewport": {
    width: "100%",
    height: "calc(100dvh - 8rem)",
    border: 0,
    display: "block",
  },
});

function readStringArray(form: FormData, key: string): string[] {
  return form.getAll(key).map((v) => String(v));
}

function buildNavItems(
  texts: string[],
  slugs: string[],
  removeIdx: number | null,
  appendBlank: boolean,
): Array<{ text: string; slug: string }> {
  const items: Array<{ text: string; slug: string }> = [];
  for (let i = 0; i < texts.length; i++) {
    if (removeIdx === i) continue;
    const text = (texts[i] ?? "").trim();
    const slug = (slugs[i] ?? "").trim().replace(/^\/+|\/+$/g, "");
    if (!text && !slug) continue;
    items.push({ text: text || slug, slug: slug || "home" });
  }
  if (appendBlank) {
    items.push({ text: "New link", slug: "home" });
  }
  return items;
}

export const siteChromePlugin = defineSitePlugin({
  id: "site-chrome",
  name: "Site Chrome",
  description:
    "Visual contextual editor for site navigation, header/sidebar identity, and social links.",
  defaultSites: ["andrew", "luke"],
  cms: {
    tabs: [
      {
        id: "settings",
        label: "Site Chrome",
        slot: "main",
        async render(ctx) {
          const [chromeRaw, previewHtml] = await Promise.all([
            ctx.getSiteChrome?.(),
            ctx.renderSiteHomePreview?.(),
          ]);
          const chrome = (chromeRaw as SiteChrome | undefined) ?? {};
          const kit = getSiteKit(ctx.siteId);
          const saved = ctx.url.searchParams.get("saved") === "1";
          const actionBase = `/${ctx.siteId}/plugins/site-chrome/settings`;

          return renderHtml(
            <Stack>
              <Inline
                mix={css({
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                })}
              >
                <Inline>
                  <h1 mix={css({ margin: 0, fontSize: "1.15rem" })}>
                    Site Chrome
                  </h1>
                  <Badge>{kit.domain}</Badge>
                </Inline>
                {saved && <Notice tone="neutral">Saved.</Notice>}
              </Inline>

              <div mix={splitWorkspaceStyles}>
                <div>
                  {ctx.siteId === "andrew" ? (
                    <AndrewChromeEditor
                      chrome={chrome}
                      actionBase={actionBase}
                    />
                  ) : ctx.siteId === "luke" ? (
                    <LukeChromeEditor chrome={chrome} actionBase={actionBase} />
                  ) : (
                    <Text tone="muted">
                      This site edits all of its content directly in Pages.
                    </Text>
                  )}
                </div>

                {previewHtml && (
                  <section mix={previewStageStyles} aria-label="Live preview">
                    <div className="preview-bar">
                      <span>Live preview · {kit.domain}</span>
                      <a
                        href={ctx.sitePublicOrigin}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Open live ↗
                      </a>
                    </div>
                    <iframe
                      className="preview-viewport"
                      title={`Live preview of ${kit.domain}`}
                      style={{
                        background: kit.background,
                        color: kit.ink,
                      }}
                      srcDoc={unsafeHTML(previewHtml)}
                    />
                  </section>
                )}
              </div>
            </Stack>,
          );
        },
        async handleAction(ctx) {
          const current =
            ((await ctx.getSiteChrome?.()) as SiteChrome | undefined) ?? {};
          const form = await ctx.request.formData();
          const intent = String(form.get("intent") ?? "");
          const next: SiteChrome = { ...current };

          if (intent === "save-identity") {
            const siteTitle = String(form.get("siteTitle") ?? "").trim();
            if (siteTitle) next.siteTitle = siteTitle;
            else delete next.siteTitle;

            if (form.has("portraitUrl")) {
              const portraitUrl = String(form.get("portraitUrl") ?? "").trim();
              if (portraitUrl) next.portraitUrl = portraitUrl;
              else delete next.portraitUrl;
            }
            if (form.has("homeBackgroundUrl")) {
              const bg = String(form.get("homeBackgroundUrl") ?? "").trim();
              if (bg) next.homeBackgroundUrl = bg;
              else delete next.homeBackgroundUrl;
            }
            if (form.has("footerEmail")) {
              const email = String(form.get("footerEmail") ?? "").trim();
              if (email) next.footerEmail = email;
              else delete next.footerEmail;
            }
          } else if (intent === "add-category") {
            const cats = [...(current.categories ?? [])];
            cats.push({ title: "NEW SECTION", items: [] });
            next.categories = cats;
          } else if (intent === "remove-category") {
            const cIdx = Number(form.get("catIndex") ?? "-1");
            const cats = (current.categories ?? []).filter(
              (_, i) => i !== cIdx,
            );
            next.categories = cats.length > 0 ? cats : undefined;
          } else if (intent === "save-category") {
            const cIdx = Number(form.get("catIndex") ?? "-1");
            const cats = [...(current.categories ?? [])];
            if (cIdx >= 0 && cIdx < cats.length) {
              const title = String(form.get("title") ?? "").trim() || "Pages";
              const backgroundImageUrl = String(
                form.get("backgroundImageUrl") ?? "",
              ).trim();
              const removeRaw = form.get("removeItemIndex");
              const removeIdx = removeRaw !== null ? Number(removeRaw) : null;
              const addItem = form.get("addItem") === "1";
              const items = buildNavItems(
                readStringArray(form, "itemText"),
                readStringArray(form, "itemSlug"),
                removeIdx,
                addItem,
              );
              cats[cIdx] = {
                title,
                ...(backgroundImageUrl ? { backgroundImageUrl } : {}),
                items,
              };
              next.categories = cats;
            }
          } else if (intent === "save-flat-nav") {
            const removeRaw = form.get("removeItemIndex");
            const removeIdx = removeRaw !== null ? Number(removeRaw) : null;
            const addItem = form.get("addItem") === "1";
            const items = buildNavItems(
              readStringArray(form, "itemText"),
              readStringArray(form, "itemSlug"),
              removeIdx,
              addItem,
            );
            next.categories =
              items.length > 0 ? [{ title: "Nav", items }] : undefined;
          } else if (intent === "save-socials") {
            const services = readStringArray(form, "socialService");
            const urls = readStringArray(form, "socialUrl");
            const icons = readStringArray(form, "socialIconUrl");
            const removeRaw = form.get("removeSocialIndex");
            const removeIdx = removeRaw !== null ? Number(removeRaw) : null;
            const addSocial = form.get("addSocial") === "1";
            const links: NonNullable<SiteChrome["socialLinks"]> = [];
            for (let i = 0; i < services.length; i++) {
              if (removeIdx === i) continue;
              const service = (services[i] ?? "").trim();
              const url = (urls[i] ?? "").trim();
              const iconUrl = (icons[i] ?? "").trim();
              if (!service && !url) continue;
              links.push({
                service: service || "Link",
                url: url || "https://",
                ...(iconUrl ? { iconUrl } : {}),
              });
            }
            if (addSocial) {
              links.push({ service: "Instagram", url: "https://" });
            }
            next.socialLinks = links.length > 0 ? links : undefined;
          }

          await ctx.setSiteChrome?.(next);
          return Response.redirect(
            `${ctx.url.origin}/${ctx.siteId}/plugins/site-chrome/settings?saved=1`,
            303,
          );
        },
      },
    ],
  },
});
