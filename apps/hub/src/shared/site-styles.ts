import { css } from "remix/component";
import { space } from "@harrhy/ui/spacing";

export const adornmentStyles = css({
  "& .image-with-adornments": {
    position: "relative",
    display: "inline-block",
    maxWidth: "100%",
    flexShrink: 0,
    alignSelf: "flex-start",
  },
  "& .image-with-adornments > img:first-child": {
    display: "block",
    maxWidth: "100%",
    height: "auto",
    objectFit: "contain",
  },
  "& .image-with-adornments > .adornment": {
    pointerEvents: "none",
    maxWidth: "none",
  },
});

export const risoStyles = css({
  "& .riso-colors": {
    display: "flex",
    flexWrap: "wrap",
    gap: "0.5rem",
  },
  "& .riso-colors button": {
    width: "7.5rem",
    height: "7.5rem",
    border: "1px solid #0002",
    borderRadius: "50%",
    padding: "0.75rem",
    color: "#fff",
    textShadow: "0 1px 4px #000a",
    cursor: "pointer",
    transition: "transform 0.15s",
  },
  "& .riso-colors button:hover": {
    transform: "scale(1.05)",
  },
});

/** Exact 1-to-1 styles from harrhy/apps/cms/sites/andrew/app/styles.ts */
export const andrewSiteStyles = css({
  containerType: "inline-size",
  containerName: "site",
  background: "var(--site-canvas, #f2f2f2)",
  color: "var(--site-ink, #232329)",
  fontFamily: "var(--site-font-ui, ui-sans-serif, system-ui, sans-serif)",
  fontSize: "16px",
  lineHeight: 1.5,
  minHeight: "100%",
  "& *": { boxSizing: "border-box" },
  "& a": { color: "inherit", textDecoration: "none" },
  "& a:hover": {
    textDecoration: "underline",
    color: "var(--site-accent, #494566)",
  },
  "& img": { maxWidth: "100%", height: "auto" },
  "& .site-layout": {
    display: "flex",
    gap: space(4),
    maxWidth: "100ch",
    margin: "auto",
    padding: space(4),
  },
  "& .site-sidebar": {
    width: "12rem",
    flexShrink: 0,
  },
  "& .site-portrait": {
    display: "block",
    width: "10rem",
    height: "10rem",
    objectFit: "contain",
    margin: `0 auto ${space(2)}`,
    borderBottom: "2px solid black",
  },
  "& .site-menu summary": { display: "none" },
  "& .site-menu section": { marginBottom: "1rem" },
  "& .site-menu h2": {
    fontSize: "1.125rem",
    minHeight: "2rem",
    backgroundSize: "contain",
    backgroundRepeat: "no-repeat",
    filter: "brightness(1.4)",
    margin: `${space(1)} 0`,
  },
  "& .site-menu ul": { listStyle: "none", padding: 0, margin: 0 },
  "& .site-menu li": { margin: `${space(0.8)} 0` },
  '& .site-menu a[aria-current="page"]': {
    textDecoration: "underline",
    textUnderlineOffset: "4px",
  },
  "& .contact-link": {
    display: "block",
    background: "#494566",
    color: "white",
    textAlign: "center",
    fontStyle: "italic",
    fontWeight: 600,
    padding: `${space(1)} ${space(2)}`,
    margin: `${space(3)} 0`,
  },
  "& .contact-link:hover": { color: "white", background: "#393550" },
  "& .social-links": {
    display: "flex",
    flexDirection: "column",
    gap: space(1),
  },
  "& .site-content": { flex: 1, minWidth: 0 },
  "& .prose": {
    display: "flex",
    flexDirection: "column",
    gap: space(2),
    maxWidth: "65ch",
    overflowWrap: "anywhere",
  },
  "& .prose p": { margin: `${space(0.5)} 0`, lineHeight: 1.8 },
  "& .prose h1": {
    fontSize: "2.25em",
    lineHeight: 1.12,
    margin: "0 0 0.6em",
    fontWeight: 800,
  },
  "& .prose h2": {
    fontSize: "1.5em",
    lineHeight: 1.35,
    margin: "1em 0 0.25em",
  },
  "& .prose h3": { fontSize: "1.25em", margin: "0.75em 0 0.25em" },
  "& .prose a": { textDecoration: "underline", fontWeight: 500 },
  "& .prose ul, & .prose ol": { paddingLeft: "1.5em", margin: "0.5em 0" },
  "& .prose li": { margin: "0.4em 0" },
  "& .prose blockquote": {
    borderLeft: "3px solid #d4d4d8",
    paddingLeft: "1em",
    fontStyle: "italic",
  },
  "& .prose hr": {
    width: "100%",
    border: 0,
    borderTop: "1px solid #ddd",
    margin: "1em 0",
  },
  "& .prose iframe": { maxWidth: "100%", border: 0 },
  "@container site (min-width: 1024px)": {
    "& .prose": {
      fontSize: "1.25rem",
    },
  },
  "@container site (max-width: 760px)": {
    "& .site-layout": {
      flexDirection: "column",
      alignItems: "center",
      padding: space(3),
      gap: space(3),
    },
    "& .site-sidebar": {
      width: "100%",
    },
    "& .site-menu summary": {
      display: "block",
      background: "#494566",
      color: "white",
      padding: `${space(1)} ${space(2)}`,
      cursor: "pointer",
      fontWeight: 700,
    },
    "& .site-menu summary:hover": {
      background: "#393550",
    },
    "& .site-menu > div": {
      padding: space(2),
    },
    "& .site-content": {
      width: "100%",
    },
  },
});

/** Exact 1-to-1 styles from harrhy/apps/cms/sites/luke/app/styles.ts */
export const lukeSiteStyles = css({
  containerType: "inline-size",
  containerName: "site",
  colorScheme: "dark",
  "--surface": "var(--site-canvas, #0b080f)",
  "--text": "var(--site-ink, #eee9f0)",
  "--muted": "#c9c3ce",
  "--line": "var(--site-border, #77717c)",
  "--section": "var(--site-surface, #171123)",
  background: "var(--surface)",
  color: "var(--text)",
  fontFamily: 'var(--site-font-ui, "EB Garamond", Garamond, Georgia, serif)',
  fontSize: "20px",
  lineHeight: 1.7,
  minHeight: "100%",
  "& *": { boxSizing: "border-box" },
  "& a": {
    color: "inherit",
    textUnderlineOffset: "5px",
    textDecorationThickness: "1px",
  },
  "& a:hover": { color: "#fff" },
  "& img": { display: "block", maxWidth: "100%", height: "auto" },
  "& .site-header": {
    position: "relative",
    maxWidth: "1440px",
    margin: "auto",
    padding: "24px 4% 26px",
    minHeight: "150px",
    textAlign: "center",
  },
  "& .site-title": {
    display: "inline-block",
    fontSize: "34px",
    lineHeight: 1.2,
    textDecoration: "none",
    fontWeight: 400,
  },
  "& .header-socials": {
    position: "absolute",
    left: "4%",
    top: "66px",
  },
  "& .social-links": {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: space(2),
  },
  "& .social-links a": {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    minWidth: "28px",
    minHeight: "32px",
  },
  "& .social-links img": {
    width: "22px",
    height: "22px",
    objectFit: "contain",
  },
  "& .site-menu": { marginTop: "28px" },
  "& .site-menu summary": { display: "none" },
  "& .site-menu nav": {
    display: "flex",
    justifyContent: "center",
    flexWrap: "wrap",
    gap: space(3),
    fontSize: "20px",
    lineHeight: 1.4,
  },
  "& .site-menu a": {
    textDecoration: "none",
    paddingBottom: "6px",
    borderBottom: "1px solid transparent",
  },
  '& .site-menu a[aria-current="page"], & .site-menu a:hover': {
    borderColor: "currentColor",
  },
  "& .site-content": {
    padding: "48px 5% 36px",
    margin: "0 auto",
    maxWidth: "1100px",
    minHeight: "40dvh",
  },
  "& .prose h1, & .prose h2, & .prose h3": {
    fontWeight: 400,
    lineHeight: 1.2,
    margin: `0 0 ${space(3)}`,
  },
  "& .prose h1": { fontSize: "48px" },
  "& .prose h2": { fontSize: "30px" },
  "& .prose h3": { fontSize: "25px" },
  "& .prose p": { margin: `0 0 ${space(2.25)}` },
  "& .prose hr": {
    border: 0,
    borderTop: "1px solid var(--line)",
    margin: `${space(4.5)} 0`,
  },
  "& .prose > img": { margin: `0 auto ${space(4)}` },
  "& .prose strong": { fontWeight: 650 },
  "& .prose em": { lineHeight: 1.4 },
  "& .home-stage": {
    backgroundPosition: "center",
    backgroundSize: "cover",
    backgroundRepeat: "no-repeat",
  },
  "& .home-stage .site-header": {
    background: "rgb(11 8 15 / 0.78)",
    backdropFilter: "blur(9px)",
    maxWidth: "none",
  },
  "& .page-home": {
    padding: `${space(5)} ${space(3)} ${space(5)}`,
    minHeight: 0,
  },
  "& .page-home .prose > img": {
    width: "min(65%, 480px)",
    aspectRatio: "655 / 740",
    objectFit: "cover",
    objectPosition: "center 44%",
    margin: "0 auto",
  },
  "& .page-works .prose": { fontSize: "18px" },
  "& .page-works h2": { fontSize: "29px", marginBottom: "28px" },
  "& .page-works p:has(> em:only-child)": { marginLeft: "36px" },
  "& .page-about h2, & .page-about h3": { textAlign: "center" },
  "& .outline-link": {
    display: "inline-block",
    border: "1px solid var(--text)",
    padding: `${space(1.5)} ${space(3)}`,
    textDecoration: "none",
    fontSize: "17px",
    lineHeight: 1.4,
  },
  "& .outline-link:hover": {
    background: "var(--text)",
    color: "var(--surface)",
  },
  "& .recording": {
    margin: `0 0 ${space(8)}`,
    display: "flex",
    flexDirection: "column",
  },
  "& .recording iframe": {
    border: 0,
    width: "100%",
    background: "#151019",
    display: "block",
    order: -1,
  },
  "& .recording-video iframe": { aspectRatio: "16 / 9", height: "auto" },
  "& .recording-caption": { textAlign: "right", marginTop: "18px" },
  "& .recording-caption h3": { fontSize: "25px", margin: `0 0 ${space(1)}` },
  "& .recording-caption p": {
    fontSize: "17px",
    color: "var(--muted)",
    margin: 0,
  },
  "& .listen-section": {
    background: "var(--section)",
    padding: `${space(5)} ${space(4)}`,
    margin: `${space(6)} -${space(4)} 0`,
    borderRadius: "2px",
  },
  "& .listen-intro": {
    marginBottom: space(4),
  },
  "& .listen-intro p": {
    color: "var(--muted)",
  },
  "& .page-contact .prose": {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    columnGap: "6%",
    alignItems: "center",
  },
  "& .page-contact .prose > img": {
    width: "100%",
    maxHeight: "620px",
    objectFit: "cover",
    margin: 0,
  },
  "& .site-footer": {
    textAlign: "center",
    padding: `${space(8)} ${space(3)} ${space(8)}`,
    fontSize: "17px",
  },
  "& .site-footer .social-links": {
    gap: space(1.5),
    marginBottom: "10px",
  },
  "@container site (max-width: 700px)": {
    "& .site-header": {
      minHeight: "auto",
      padding: "20px 5% 18px",
    },
    "& .site-title": {
      fontSize: "26px",
    },
    "& .header-socials": { display: "none" },
    "& .site-menu": {
      marginTop: "16px",
    },
    "& .site-menu nav": {
      gap: space(2),
      fontSize: "17px",
    },
    "& .site-content": {
      padding: "28px 5% 28px",
    },
    "& .prose h1": { fontSize: "34px" },
    "& .prose h2": { fontSize: "24px" },
    "& .listen-section": {
      margin: `${space(4)} 0 0`,
      padding: `${space(4)} ${space(3)}`,
    },
    "& .page-contact .prose": {
      display: "flex",
      flexDirection: "column",
    },
  },
});
