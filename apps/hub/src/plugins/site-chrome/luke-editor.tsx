import { Button, Inline, Panel, Stack, Text } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import type { SiteChrome } from "../../shared/sites.ts";

const fieldStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.2rem",
  fontSize: "0.78rem",
  color: tokens.muted,
  "& input": {
    font: "inherit",
    fontSize: "0.84rem",
    padding: "0.4rem 0.55rem",
    border: `1px solid ${tokens.border}`,
    borderRadius: "4px",
    background: tokens.surface,
    color: tokens.ink,
    width: "100%",
    boxSizing: "border-box",
  },
});

const heroPreviewStyles = css({
  width: "100%",
  height: "72px",
  borderRadius: "6px",
  border: `1px solid ${tokens.border}`,
  backgroundColor: "#0b080f",
  backgroundSize: "cover",
  backgroundPosition: "center",
});

const navRowStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr) auto",
  gap: "0.4rem",
  alignItems: "center",
  "& input": {
    font: "inherit",
    fontSize: "0.82rem",
    padding: "0.35rem 0.5rem",
    border: `1px solid ${tokens.border}`,
    borderRadius: "4px",
    background: tokens.surface,
    color: tokens.ink,
    width: "100%",
    boxSizing: "border-box",
  },
});

const socialRowStyles = css({
  display: "grid",
  gridTemplateColumns:
    "24px minmax(0, 0.8fr) minmax(0, 1.2fr) minmax(0, 1fr) auto",
  gap: "0.4rem",
  alignItems: "center",
  "& input": {
    font: "inherit",
    fontSize: "0.8rem",
    padding: "0.35rem 0.45rem",
    border: `1px solid ${tokens.border}`,
    borderRadius: "4px",
    background: tokens.surface,
    color: tokens.ink,
    width: "100%",
    boxSizing: "border-box",
  },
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

        <Panel>
          <form method="post" action={actionBase}>
            <input type="hidden" name="intent" value="save-socials" />
            <Stack>
              <Inline
                mix={css({
                  justifyContent: "space-between",
                  alignItems: "center",
                })}
              >
                <strong>Social Links</strong>
                <Button
                  type="submit"
                  name="addSocial"
                  value="1"
                  variant="quiet"
                >
                  + Add social
                </Button>
              </Inline>
              {socialLinks.length === 0 ? (
                <Text tone="muted">No social links yet.</Text>
              ) : (
                socialLinks.map((link, sIdx) => (
                  <div key={`${link.service}-${sIdx}`} mix={socialRowStyles}>
                    {link.iconUrl ? (
                      <img
                        src={link.iconUrl}
                        alt=""
                        width={20}
                        height={20}
                        style={{
                          objectFit: "contain",
                          background: "#0b080f",
                          borderRadius: "4px",
                          padding: "2px",
                        }}
                      />
                    ) : (
                      <span />
                    )}
                    <input
                      type="text"
                      name="socialService"
                      value={link.service}
                      placeholder="Instagram"
                    />
                    <input
                      type="url"
                      name="socialUrl"
                      value={link.url}
                      placeholder="https://..."
                    />
                    <input
                      type="text"
                      name="socialIconUrl"
                      value={link.iconUrl ?? ""}
                      placeholder="Icon URL (optional)"
                    />
                    <Button
                      type="submit"
                      name="removeSocialIndex"
                      value={String(sIdx)}
                      variant="quiet"
                    >
                      ×
                    </Button>
                  </div>
                ))
              )}
              {socialLinks.length > 0 && (
                <div>
                  <Button type="submit" variant="primary">
                    Save socials
                  </Button>
                </div>
              )}
            </Stack>
          </form>
        </Panel>
      </Stack>
    );
  };
}
