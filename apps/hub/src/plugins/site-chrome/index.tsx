import {
  Badge,
  Button,
  Inline,
  Notice,
  Panel,
  Stack,
  Text,
} from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { defineSitePlugin } from "@harrhy/teacms/plugins";
import { css } from "remix/component";
import type { SiteChrome } from "../../shared/sites.ts";
import { renderHtml } from "../../views/html.ts";

const fieldStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.25rem",
  fontSize: "0.84rem",
  "& input, & textarea": {
    font: "inherit",
    padding: "0.45rem 0.6rem",
    border: `1px solid ${tokens.border}`,
    borderRadius: "4px",
    background: tokens.surface,
    color: tokens.ink,
    width: "100%",
    boxSizing: "border-box",
  },
  "& textarea": {
    fontFamily: tokens.font.mono,
    fontSize: "0.8rem",
    lineHeight: 1.5,
  },
});

function formatNavCategories(categories: SiteChrome["categories"]): string {
  if (!categories || categories.length === 0) return "";
  return categories
    .map((cat) => {
      const header = cat.backgroundImageUrl
        ? `## ${cat.title} | ${cat.backgroundImageUrl}`
        : `## ${cat.title}`;
      const items = cat.items.map((item) => `${item.text} | ${item.slug}`);
      return [header, ...items].join("\n");
    })
    .join("\n\n");
}

function parseNavCategories(raw: string): SiteChrome["categories"] {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const categories: NonNullable<SiteChrome["categories"]> = [];
  let current: NonNullable<SiteChrome["categories"]>[number] | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("##")) {
      const rest = trimmed.replace(/^#+\s*/, "");
      const [titleRaw, bgRaw] = rest.split("|");
      const title = (titleRaw ?? "").trim() || "Pages";
      const backgroundImageUrl = bgRaw?.trim() || undefined;
      current = {
        title,
        ...(backgroundImageUrl ? { backgroundImageUrl } : {}),
        items: [],
      };
      categories.push(current);
      continue;
    }
    const [textRaw, slugRaw] = trimmed.split("|");
    const text = (textRaw ?? "").trim();
    const slug = (slugRaw ?? textRaw ?? "").trim().replace(/^\/+|\/+$/g, "");
    if (!text) continue;
    if (!current) {
      current = { title: "Pages", items: [] };
      categories.push(current);
    }
    current.items.push({ text, slug: slug || "home" });
  }
  return categories.length > 0 ? categories : undefined;
}

function formatSocialLinks(links: SiteChrome["socialLinks"]): string {
  if (!links || links.length === 0) return "";
  return links
    .map((link) =>
      link.iconUrl
        ? `${link.service} | ${link.url} | ${link.iconUrl}`
        : `${link.service} | ${link.url}`,
    )
    .join("\n");
}

function parseSocialLinks(raw: string): SiteChrome["socialLinks"] {
  const links: NonNullable<SiteChrome["socialLinks"]> = [];
  for (const line of raw.replace(/\r\n/g, "\n").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [serviceRaw, urlRaw, iconRaw] = trimmed.split("|");
    const service = (serviceRaw ?? "").trim();
    const url = (urlRaw ?? "").trim();
    const iconUrl = iconRaw?.trim() || undefined;
    if (!service || !url) continue;
    links.push({ service, url, ...(iconUrl ? { iconUrl } : {}) });
  }
  return links.length > 0 ? links : undefined;
}

export const siteChromePlugin = defineSitePlugin({
  id: "site-chrome",
  name: "Site Chrome",
  description:
    "Edit your site header title, portrait/hero image, navigation links, social links, and footer email.",
  defaultSites: ["jack", "andrew", "luke", "steve", "rotund"],
  cms: {
    tabs: [
      {
        id: "settings",
        label: "Site Chrome",
        slot: "main",
        async render(ctx) {
          const chrome =
            ((await ctx.getSiteChrome?.()) as SiteChrome | undefined) ?? {};
          const saved = ctx.url.searchParams.get("saved") === "1";
          const actionBase = `/${ctx.siteId}/plugins/site-chrome/settings`;

          return renderHtml(
            <Stack mix={css({ maxWidth: "46rem" })}>
              <Inline>
                <h1>Site Chrome &amp; Navigation</h1>
                <Badge>{ctx.siteId}</Badge>
              </Inline>
              <Text tone="muted">
                Customize your site&apos;s header title, portrait or background
                image, navigation links, social links, and footer contact email.
              </Text>
              {saved && <Notice tone="neutral">Site chrome saved.</Notice>}
              <Panel>
                <form method="post" action={actionBase}>
                  <Stack>
                    <label mix={fieldStyles}>
                      Site header title (optional)
                      <input
                        type="text"
                        name="siteTitle"
                        value={chrome.siteTitle ?? ""}
                        maxLength={120}
                        placeholder="Leave blank to use default site name"
                      />
                    </label>
                    <label mix={fieldStyles}>
                      Portrait image URL (optional)
                      <input
                        type="text"
                        name="portraitUrl"
                        value={chrome.portraitUrl ?? ""}
                        maxLength={512}
                        placeholder="/asset/site/..."
                      />
                    </label>
                    <label mix={fieldStyles}>
                      Home background image URL (optional)
                      <input
                        type="text"
                        name="homeBackgroundUrl"
                        value={chrome.homeBackgroundUrl ?? ""}
                        maxLength={512}
                        placeholder="/asset/site/..."
                      />
                    </label>
                    <label mix={fieldStyles}>
                      Footer email (optional)
                      <input
                        type="email"
                        name="footerEmail"
                        value={chrome.footerEmail ?? ""}
                        maxLength={200}
                        placeholder="you@example.com"
                      />
                    </label>
                    <label mix={fieldStyles}>
                      Navigation sections &amp; links (one per line: Label |
                      slug, start a section with ## Section Name)
                      <textarea
                        name="categories"
                        rows={8}
                        value={formatNavCategories(chrome.categories)}
                      />
                    </label>
                    <label mix={fieldStyles}>
                      Social links (one per line: Service | https://... |
                      optional icon URL)
                      <textarea
                        name="socialLinks"
                        rows={5}
                        value={formatSocialLinks(chrome.socialLinks)}
                      />
                    </label>
                    <div>
                      <Button type="submit" variant="primary">
                        Save Site Chrome
                      </Button>
                    </div>
                  </Stack>
                </form>
              </Panel>
            </Stack>,
          );
        },
        async handleAction(ctx) {
          const form = await ctx.request.formData();
          const siteTitle = String(form.get("siteTitle") ?? "").trim();
          const portraitUrl = String(form.get("portraitUrl") ?? "").trim();
          const homeBackgroundUrl = String(
            form.get("homeBackgroundUrl") ?? "",
          ).trim();
          const footerEmail = String(form.get("footerEmail") ?? "").trim();
          const categories = parseNavCategories(
            String(form.get("categories") ?? ""),
          );
          const socialLinks = parseSocialLinks(
            String(form.get("socialLinks") ?? ""),
          );

          const next: SiteChrome = {
            ...(siteTitle ? { siteTitle } : {}),
            ...(portraitUrl ? { portraitUrl } : {}),
            ...(homeBackgroundUrl ? { homeBackgroundUrl } : {}),
            ...(footerEmail ? { footerEmail } : {}),
            ...(categories ? { categories } : {}),
            ...(socialLinks ? { socialLinks } : {}),
          };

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
