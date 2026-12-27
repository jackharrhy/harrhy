import { css } from "remix/component";

export const cameraHomeStyles = css({
  minHeight: "100dvh",
  width: "100%",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  fontFamily: '"Inter", system-ui, -apple-system, sans-serif',
  color: "var(--site-ink, #111111)",
  boxSizing: "border-box",
  padding: "3rem 1.5rem 5rem",
  "& main": {
    width: "100%",
    maxWidth: "32rem",
    textAlign: "left",
  },
});

export const cameraHomeProseStyles = css({
  fontFamily: '"Inter", system-ui, -apple-system, sans-serif',
  color: "var(--site-ink, #111111)",
  "& h1": {
    fontSize: "2rem",
    fontWeight: 700,
    margin: "0 0 1.25rem",
    letterSpacing: "-0.03em",
    lineHeight: 1.15,
    color: "var(--site-ink, #111111)",
  },
  "& p": {
    fontSize: "0.95rem",
    lineHeight: 1.55,
    color: "rgba(17, 17, 17, 0.65)",
    margin: "0 0 1.25rem",
  },
  "& ul": {
    display: "flex",
    flexDirection: "column",
    gap: 0,
    margin: 0,
    padding: 0,
    paddingLeft: 0,
    listStyle: "none",
    borderTop: "1px solid rgba(17, 17, 17, 0.1)",
  },
  "& li": {
    margin: 0,
    padding: 0,
    fontSize: "1.125rem",
    lineHeight: 1.4,
    borderBottom: "1px solid rgba(17, 17, 17, 0.1)",
  },
  "& li a": {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "1rem",
    padding: "0.95rem 0.25rem",
    color: "var(--site-ink, #111111)",
    textDecoration: "none",
    fontWeight: 500,
    transition: "background-color 140ms ease, opacity 140ms ease",
  },
  "& li a::after": {
    content: '"→"',
    opacity: 0.35,
    transition: "transform 160ms ease, opacity 160ms ease",
  },
  "& li a:hover": {
    backgroundColor: "rgba(17, 17, 17, 0.03)",
    textDecoration: "none",
  },
  "& li a:hover::after": {
    opacity: 0.9,
    transform: "translateX(3px)",
  },
  "& a": {
    color: "var(--site-ink, #111111)",
  },
  "@media (max-width: 600px)": {
    "& h1": {
      fontSize: "1.65rem",
    },
    "& li": {
      fontSize: "1rem",
    },
  },
});

export const cameraGalleryStyles = css({
  display: "flex",
  width: "100%",
  flexDirection: "column",
  alignItems: "center",
  fontFamily: '"Inter", system-ui, -apple-system, sans-serif',
  color: "var(--site-ink, #111111)",
  boxSizing: "border-box",
  "& *, & *::before, & *::after": {
    boxSizing: "border-box",
  },
  "& > div": {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    width: "100%",
  },
  "& .camera-section": {
    "--gallery-image-max-width": "100%",
    "--gallery-image-max-height": "100%",
    display: "flex",
    width: "100%",
    height: "100vh",
    alignItems: "center",
    justifyContent: "center",
    padding: "4rem 2rem",
  },
  "& .camera-section a[data-gallery-image], & .camera-insert a[data-gallery-image], & .camera-banner-fly-fest-header a[data-gallery-image], & .camera-card a[data-gallery-image]":
    {
      display: "contents",
    },
  "& .camera-section img": {
    width: "auto",
    height: "auto",
    maxWidth: "var(--gallery-image-max-width, 100%)",
    maxHeight: "var(--gallery-image-max-height, 100%)",
  },
  "& .camera-banner-demo-night-header": {
    display: "flex",
    flexDirection: "column",
    gap: "0.5rem",
    margin: "2rem auto",
    padding: "1.5rem",
    borderRadius: "0.5rem",
    boxShadow: "3px 3px 0px 0 rgba(0, 0, 0, 1)",
    border: "2px solid #000000",
    backgroundColor: "oklch(96.47% 0.0401 157.79)",
    color: "#111111",
    width: "100%",
    maxWidth: "min(42rem, 80vw)",
  },
  "& .camera-banner-demo-night-header h1": {
    margin: 0,
    fontSize: "2rem",
    fontWeight: 700,
    lineHeight: 1.2,
  },
  "& .camera-banner-demo-night-header p": {
    margin: 0,
    lineHeight: 1.5,
  },
  "& .camera-banner-demo-night-header .definition": {
    fontSize: "0.8rem",
    fontStyle: "italic",
    color: "#111111",
  },
  "& .camera-banner-demo-night-notice": {
    display: "flex",
    flexDirection: "column",
    gap: "1rem",
    maxWidth: "min(38rem, 70vw)",
    margin: "1rem auto 2rem",
  },
  "& .camera-banner-demo-night-notice p": {
    margin: 0,
    lineHeight: 1.5,
  },
  "& .camera-banner-demo-night-notice p:first-child": {
    fontSize: "1.2rem",
    fontWeight: 600,
    textAlign: "center",
  },
  "& .camera-banner-fly-fest-header": {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    height: "100vh",
    width: "100%",
    padding: "0 1rem",
    textAlign: "center",
  },
  "& .camera-banner-fly-fest-header img": {
    width: "auto",
    height: "auto",
    maxWidth: "100%",
    maxHeight: "85%",
  },
  "& .camera-banner-fly-fest-header p": {
    padding: "0 1rem",
    margin: "1rem 0 0",
  },
  "& .camera-banner-fly-fest-notice": {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    width: "100%",
    backgroundColor: "rgba(255, 0, 0, 0.2)",
    padding: "1rem 3rem",
    textAlign: "center",
  },
  "& .camera-banner-fly-fest-notice > p": {
    margin: 0,
    textAlign: "center",
    fontSize: "1.5rem",
    fontStyle: "italic",
    color: "rgba(0, 0, 0, 0.5)",
  },
  "& .camera-banner-fly-fest-notice > div p": {
    margin: "0.75rem 0",
  },
  "& .camera-banner-headstone": {
    width: "100%",
    textAlign: "center",
  },
  "& .camera-banner-headstone p": {
    margin: "2rem 0",
    fontSize: "6rem",
  },
  "& .camera-insert": {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    maxHeight: "60vh",
    padding: "1rem 2rem",
  },
  "& .camera-insert img": {
    width: "auto",
    height: "auto",
    maxWidth: "100%",
    maxHeight: "56vh",
  },
  "& .camera-insert.dino img": {
    border: "4px solid #d27b4f",
  },
  "& .camera-insert.stickers img": {
    border: "5px solid #dc9400",
  },
  "& .camera-section.zombie": {
    backgroundColor: "#000000",
  },
  "& .camera-section.sparkles p": {
    margin: "1rem 4rem",
    fontSize: "5rem",
  },
  "& .camera-section.trading img": {
    height: "50%",
    transition: "all ease-out 0.35s",
    transform: "rotate(-2deg)",
  },
  "& .camera-section.trading img:hover": {
    transform: "scale(1.5) rotate(-1deg)",
  },
  "& .camera-section.wellness": {
    flexDirection: "column",
    marginTop: "15rem",
  },
  "& .camera-section.wellness img": {
    height: "50%",
  },
  "& .camera-section.wellness .camera-download-btn": {
    display: "inline-block",
    marginTop: "3rem",
    padding: "0.5rem 1rem",
    fontSize: "1.25rem",
    fontFamily: "monospace",
    backgroundColor: "#ffffff",
    color: "#111111",
    border: "1px solid #111111",
    textDecoration: "none",
  },
  "& .camera-section.double > div": {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    maxWidth: "100%",
    maxHeight: "100%",
    padding: "0 2rem",
    aspectRatio: "2 / 1.6",
  },
  "& .camera-section.double img": {
    margin: "0 1rem",
  },
  "& .camera-section.posters": {
    backgroundColor: "#191c1d",
    padding: "4rem",
  },
  "& .camera-section.posters img": {
    aspectRatio: "2.5 / 4",
  },
  "& .camera-section.knobs > div": {
    aspectRatio: "5 / 3",
  },
  "& .camera-section.knobs .small": {
    height: "50%",
  },
  "& .camera-section.chris-setup .small": {
    height: "50%",
    marginRight: "1rem",
  },
  "& .camera-section.planes-double-1 > div, & .camera-section.planes-double-2 > div":
    {
      aspectRatio: "5.1 / 3",
    },
  "& .camera-section.planes-double-1 .raine, & .camera-section.planes-double-2 .nick":
    {
      height: "70%",
    },
  "& .camera-card": {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    height: "60vh",
    margin: "5rem 0 1rem",
    padding: "4rem 1rem",
    fontSize: "1.5rem",
  },
  "& .camera-card > a": {
    textDecoration: "none",
    color: "inherit",
  },
  "& .camera-card img": {
    width: "auto",
    height: "auto",
    maxHeight: "50vh",
    maxWidth: "100%",
    animation: "camera-cd-spin 12s ease-in-out infinite",
  },
  "@keyframes camera-cd-spin": {
    "0%": { transform: "rotate(4deg)" },
    "50%": { transform: "rotate(-4deg)" },
    "100%": { transform: "rotate(4deg)" },
  },
  "@media (max-width: 1200px)": {
    "& .camera-banner-fly-fest-header, & .camera-section, & .camera-insert": {
      height: "auto",
    },
    "& .camera-section.sparkles, & .camera-section.double > div": {
      flexDirection: "column",
      aspectRatio: "auto",
    },
    "& .camera-section.sparkles img": {
      maxHeight: "75%",
    },
    "& .camera-section.posters img": {
      margin: "1rem",
    },
  },
});

export const cameraDarkroomStyles = css({
  position: "relative",
  display: "flex",
  width: "100%",
  minHeight: "100dvh",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  backgroundColor: "#000000",
  color: "rgba(255, 255, 255, 0.6)",
  fontFamily: '"Inter", system-ui, -apple-system, sans-serif',
  padding: "2rem 1rem",
  boxSizing: "border-box",
  "& .camera-darkroom-back": {
    position: "fixed",
    top: "1rem",
    left: "1.25rem",
    color: "rgba(255, 255, 255, 0.45)",
    textDecoration: "none",
    fontSize: "0.9rem",
  },
  "& .camera-darkroom-back:hover": {
    color: "rgba(255, 255, 255, 0.9)",
  },
  "& img": {
    width: "auto",
    height: "auto",
    maxWidth: "80vw",
    maxHeight: "80vh",
    margin: "0 auto",
    display: "block",
  },
  "& p": {
    margin: "1rem",
    textAlign: "center",
    fontSize: "0.95rem",
  },
});
