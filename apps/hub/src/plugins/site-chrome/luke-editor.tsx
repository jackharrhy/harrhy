import { Button, Inline, Panel, Stack, Text } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import type { SiteChrome } from "../../shared/sites.ts";
import {
  chromeFieldStyles as fieldStyles,
  chromeItemRowStyles as navRowStyles,
  ChromeSocialLinksPanel,
} from "./editor-shared.tsx";

const heroPreviewStyles = css({
  width: "100%",
  height: "72px",
  borderRadius: "6px",
  border: `1px solid ${tokens.border}`,
  backgroundColor: "#0b080f",
  backgroundSize: "cover",
  backgroundPosition: "center",
});

export function LukeChromeEditor(
  handle: Handle<{
    chrome: SiteChrome;
    actionBase: string;
  }>,
) {
  return () => {
    const { chrome, actionBase } = handle.props;
    const navItems = chrome.categories?.[0]?.items ?? [];
    const socialLinks = chrome.socialLinks ?? [];

    return (
      <Stack>
        <Panel>
          <form method="post" action={actionBase}>
            <input type="hidden" name="intent" value="save-identity" />
            <Stack>
              <strong>Header, Hero Background &amp; Footer</strong>
              <label mix={fieldStyles}>
                Header title
                <input
                  type="text"
                  name="siteTitle"
                  value={chrome.siteTitle ?? ""}
                  placeholder="luke blackmore | composer"
                />
              </label>
              {chrome.homeBackgroundUrl && (
                <div
                  mix={heroPreviewStyles}
                  style={{
                    backgroundImage: `url(${chrome.homeBackgroundUrl})`,
                  }}
                />
              )}
              <label mix={fieldStyles}>
                Home background image URL
                <input
                  type="text"
                  name="homeBackgroundUrl"
                  value={chrome.homeBackgroundUrl ?? ""}
                  placeholder="/asset/site/luke/score.png"
                />
              </label>
              <label mix={fieldStyles}>
                Footer email
                <input
                  type="email"
                  name="footerEmail"
                  value={chrome.footerEmail ?? ""}
                  placeholder="luke.blackmore.composer@gmail.com"
                />
              </label>
              <div>
                <Button type="submit" variant="primary">
                  Save header &amp; footer
                </Button>
              </div>
            </Stack>
          </form>
        </Panel>

        <Panel>
          <form method="post" action={actionBase}>
            <input type="hidden" name="intent" value="save-flat-nav" />
            <Stack>
              <Inline
                mix={css({
                  justifyContent: "space-between",
                  alignItems: "center",
                })}
              >
                <strong>Top Navigation Links</strong>
                <Button type="submit" name="addItem" value="1" variant="quiet">
                  + Add link
                </Button>
              </Inline>
              {navItems.length === 0 ? (
                <Text tone="muted">
                  Using automatic page list. Add links to customize order.
                </Text>
              ) : (
                navItems.map((item, idx) => (
                  <div key={`${item.slug}-${idx}`} mix={navRowStyles}>
                    <input
                      type="text"
                      name="itemText"
                      value={item.text}
                      placeholder="works"
                    />
                    <input
                      type="text"
                      name="itemSlug"
                      value={item.slug}
                      placeholder="works"
                    />
                    <Button
                      type="submit"
                      name="removeItemIndex"
                      value={String(idx)}
                      variant="quiet"
                    >
                      ×
                    </Button>
                  </div>
                ))
              )}
              {navItems.length > 0 && (
                <div>
                  <Button type="submit" variant="primary">
                    Save navigation
                  </Button>
                </div>
              )}
            </Stack>
          </form>
        </Panel>

        <ChromeSocialLinksPanel
          socialLinks={socialLinks}
          actionBase={actionBase}
          showIconUrl
        />
      </Stack>
    );
  };
}
