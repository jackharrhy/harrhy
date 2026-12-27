import { Button, Inline, Panel, Stack, Text } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import type { SiteChrome } from "../../shared/sites.ts";

type SiteChromeSocialLink = NonNullable<SiteChrome["socialLinks"]>[number];

export const chromeFieldStyles = css({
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

export const chromeItemRowStyles = css({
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

const chromeSocialWithIconRowStyles = css({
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

export function ChromeSocialLinksPanel(
  handle: Handle<{
    socialLinks: readonly SiteChromeSocialLink[];
    actionBase: string;
    showIconUrl?: boolean;
  }>,
) {
  return () => {
    const { socialLinks, actionBase, showIconUrl = false } = handle.props;
    const rowStyles = showIconUrl
      ? chromeSocialWithIconRowStyles
      : chromeItemRowStyles;

    return (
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
              <Button type="submit" name="addSocial" value="1" variant="quiet">
                + Add social
              </Button>
            </Inline>
            {socialLinks.length === 0 ? (
              <Text tone="muted">No social links yet.</Text>
            ) : (
              socialLinks.map((link, sIdx) => (
                <div key={`${link.service}-${sIdx}`} mix={rowStyles}>
                  {showIconUrl &&
                    (link.iconUrl ? (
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
                    ))}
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
                  {showIconUrl && (
                    <input
                      type="text"
                      name="socialIconUrl"
                      value={link.iconUrl ?? ""}
                      placeholder="Icon URL (optional)"
                    />
                  )}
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
    );
  };
}
