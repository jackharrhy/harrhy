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

const thumbRowStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.75rem",
});

const portraitThumbStyles = css({
  width: "64px",
  height: "64px",
  objectFit: "cover",
  borderRadius: "6px",
  border: `1px solid ${tokens.border}`,
  background: tokens.canvas,
  flexShrink: 0,
});

const brushThumbStyles = css({
  height: "24px",
  maxWidth: "120px",
  objectFit: "contain",
  borderRadius: "3px",
  border: `1px solid ${tokens.border}`,
  background: "#f2f2f2",
  padding: "2px 6px",
});

const itemRowStyles = css({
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

export function AndrewChromeEditor(
  handle: Handle<{
    chrome: SiteChrome;
    actionBase: string;
  }>,
) {
  return () => {
    const { chrome, actionBase } = handle.props;
    const categories = chrome.categories ?? [];
    const socialLinks = chrome.socialLinks ?? [];

    return (
      <Stack>
        <Panel>
          <form method="post" action={actionBase}>
            <input type="hidden" name="intent" value="save-identity" />
            <Stack>
              <strong>Sidebar Portrait &amp; Title</strong>
              <div mix={thumbRowStyles}>
                {chrome.portraitUrl ? (
                  <img
                    src={chrome.portraitUrl}
                    alt="Andrew portrait"
                    mix={portraitThumbStyles}
                  />
                ) : (
                  <div mix={portraitThumbStyles} />
                )}
                <Stack mix={css({ flex: 1 })}>
                  <label mix={fieldStyles}>
                    Portrait image URL
                    <input
                      type="text"
                      name="portraitUrl"
                      value={chrome.portraitUrl ?? ""}
                      placeholder="/asset/site/andrew/..."
                    />
                  </label>
                  <label mix={fieldStyles}>
                    Fallback title (shown if no portrait)
                    <input
                      type="text"
                      name="siteTitle"
                      value={chrome.siteTitle ?? ""}
                      placeholder="Andrew Gosse"
                    />
                  </label>
                </Stack>
              </div>
              <div>
                <Button type="submit" variant="primary">
                  Save portrait
                </Button>
              </div>
            </Stack>
          </form>
        </Panel>

        <Panel>
          <Stack>
            <Inline
              mix={css({
                justifyContent: "space-between",
                alignItems: "center",
              })}
            >
              <strong>Sidebar Navigation Sections</strong>
              <form method="post" action={actionBase}>
                <input type="hidden" name="intent" value="add-category" />
                <Button type="submit" variant="quiet">
                  + Add section
                </Button>
              </form>
            </Inline>

            {categories.length === 0 ? (
              <Text tone="muted">
                Using automatic page list. Add a section to group links in your
                sidebar.
              </Text>
            ) : (
              categories.map((cat, cIdx) => (
                <Panel key={`${cat.title}-${cIdx}`}>
                  <Stack>
                    <form method="post" action={actionBase}>
                      <input
                        type="hidden"
                        name="intent"
                        value="save-category"
                      />
                      <input
                        type="hidden"
                        name="catIndex"
                        value={String(cIdx)}
                      />
                      <Stack>
                        <Inline
                          mix={css({
                            justifyContent: "space-between",
                            alignItems: "center",
                          })}
                        >
                          <Inline>
                            <strong>{cat.title || "Untitled section"}</strong>
                            {cat.backgroundImageUrl && (
                              <img
                                src={cat.backgroundImageUrl}
                                alt=""
                                mix={brushThumbStyles}
                              />
                            )}
                          </Inline>
                          <Button
                            type="submit"
                            name="intent"
                            value="remove-category"
                            variant="quiet"
                          >
                            Remove section
                          </Button>
                        </Inline>
                        <Inline mix={css({ flexWrap: "wrap" })}>
                          <label mix={[fieldStyles, css({ flex: "1 1 8rem" })]}>
                            Section title
                            <input
                              type="text"
                              name="title"
                              value={cat.title}
                              placeholder="LISTEN"
                            />
                          </label>
                          <label
                            mix={[fieldStyles, css({ flex: "2 1 12rem" })]}
                          >
                            Brush header image URL (optional)
                            <input
                              type="text"
                              name="backgroundImageUrl"
                              value={cat.backgroundImageUrl ?? ""}
                              placeholder="/asset/site/andrew/..."
                            />
                          </label>
                        </Inline>

                        <Stack>
                          {cat.items.map((item, iIdx) => (
                            <div key={`${cIdx}-${iIdx}`} mix={itemRowStyles}>
                              <input
                                type="text"
                                name="itemText"
                                value={item.text}
                                placeholder="Link label"
                              />
                              <input
                                type="text"
                                name="itemSlug"
                                value={item.slug}
                                placeholder="page-slug"
                              />
                              <Button
                                type="submit"
                                name="removeItemIndex"
                                value={String(iIdx)}
                                variant="quiet"
                              >
                                ×
                              </Button>
                            </div>
                          ))}
                        </Stack>

                        <Inline>
                          <Button type="submit" variant="primary">
                            Save section
                          </Button>
                          <Button
                            type="submit"
                            name="addItem"
                            value="1"
                            variant="quiet"
                          >
                            + Add link
                          </Button>
                        </Inline>
                      </Stack>
                    </form>
                  </Stack>
                </Panel>
              ))
            )}
          </Stack>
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
                  <div key={`${link.service}-${sIdx}`} mix={itemRowStyles}>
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
