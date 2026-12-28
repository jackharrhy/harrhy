import { plowTheme, themeRoot, themeStyles, tokens } from "@harrhy/ui/theme";
import { css, type Handle, type RemixNode } from "remix/component";
import { SocialMeta } from "../social-meta.tsx";

const bodyStyles = css({
  margin: 0,
  minHeight: "100dvh",
  background: tokens.canvas,
  color: tokens.ink,
  fontFamily: tokens.font.ui,
});

/**
 * Shared HTML document shell for all Map Kit views (plow.harrhy.xyz, map.harrhy.xyz, etc.).
 * Applies the canonical sharp-cornered utilitarian map theme (`plowTheme`).
 */
export function MapPageShell(
  handle: Handle<{
    title: string;
    description: string;
    socialTitle?: string;
    children: RemixNode;
  }>,
) {
  return () => {
    const { title, description, socialTitle, children } = handle.props;
    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta
            name="viewport"
            content="width=device-width, initial-scale=1, viewport-fit=cover"
          />
          <meta name="theme-color" content="#f2efe9" />
          <SocialMeta
            title={socialTitle ?? title}
            description={description}
            image="/og.png"
            card="summary_large_image"
          />
          <link rel="icon" type="image/png" href="/favicon.png" />
          <title>{title}</title>
        </head>
        <body mix={[themeStyles(plowTheme), themeRoot, bodyStyles]}>
          {children}
        </body>
      </html>
    );
  };
}
