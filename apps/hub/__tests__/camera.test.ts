import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveHostTarget } from "../src/host-routing.ts";
import { findCameraMediaInMarkdown } from "../src/plugins/camera/ssr.tsx";
import { getSiteKit } from "../src/shared/sites.ts";
import { renderSitePreviewHtml } from "../src/views/standalone-site.tsx";

const SAMPLE_GALLERY_MD = [
  "```component",
  "CameraBanner",
  "variant: fly-fest-header",
  "key: assets-poster",
  "small: /asset/site/camera/fly-fest-oct2022/assets/poster.small.jpg",
  "full: /asset/site/camera/fly-fest-oct2022/assets/poster.jpg",
  "alt: Fly Festival poster",
  "w: 1000",
  "h: 1500",
  "body: photos from fly festival",
  "linkHref: https://jackharrhy.dev",
  "linkLabel: jack harrhy",
  "```",
  "",
  "```component",
  "CameraPhoto",
  "key: faiaz-pizza",
  "small: /asset/site/camera/demo-night-2-nov2025/faiaz-pizza.small.jpg",
  "full: /asset/site/camera/demo-night-2-nov2025/faiaz-pizza.jpg",
  "alt: faiaz pizza",
  "exif: FUJIFILM X-T2 / ISO 800 / f1.4 / 35mm / 1/125s",
  "w: 1200",
  "h: 800",
  "fullW: 4800",
  "fullH: 3200",
  "```",
  "",
  "```component",
  "CameraPair",
  "variant: knobs",
  "leftKey: knobs-vert",
  "leftSmall: /asset/site/camera/fly-fest-oct2022/knobs-vert.small.jpg",
  "leftFull: /asset/site/camera/fly-fest-oct2022/knobs-vert.jpg",
  "leftAlt: knobs vert",
  "leftExif: FUJIFILM X-T2 / ISO 400 / f2 / 56mm / 1/250s",
  "leftClass: small",
  "rightKey: knobs-wide",
  "rightSmall: /asset/site/camera/fly-fest-oct2022/knobs-wide.small.jpg",
  "rightFull: /asset/site/camera/fly-fest-oct2022/knobs-wide.jpg",
  "rightAlt: knobs wide",
  "rightExif: FUJIFILM X-T2 / ISO 400 / f2 / 56mm / 1/250s",
  "```",
  "",
  "```component",
  "CameraCard",
  "key: assets-cd-greta",
  "src: /asset/site/camera/fly-fest-oct2022/assets/cd-greta.png",
  "href: https://www.instagram.com/gretaandthegoldfish/",
  "label: @gretaandthegoldfish",
  "```",
].join("\n");

describe("camera site & plugin", () => {
  it("routes jack.camera, www.jack.camera, and camera.localhost to the camera TeaCMS site", () => {
    assert.deepEqual(resolveHostTarget(new URL("https://jack.camera/")), {
      app: "site",
      siteId: "camera",
    });
    assert.deepEqual(resolveHostTarget(new URL("https://www.jack.camera/")), {
      app: "site",
      siteId: "camera",
    });
    assert.deepEqual(resolveHostTarget(new URL("http://camera.localhost/")), {
      app: "site",
      siteId: "camera",
    });
  });

  it("extracts photo, pair, card, and banner media from gallery markdown for darkroom routes", () => {
    assert.deepEqual(
      findCameraMediaInMarkdown(SAMPLE_GALLERY_MD, "faiaz-pizza"),
      {
        key: "faiaz-pizza",
        src: "/asset/site/camera/demo-night-2-nov2025/faiaz-pizza.jpg",
        alt: "faiaz pizza",
        exif: "FUJIFILM X-T2 / ISO 800 / f1.4 / 35mm / 1/125s",
        width: 4800,
        height: 3200,
      },
    );
    assert.equal(
      findCameraMediaInMarkdown(SAMPLE_GALLERY_MD, "knobs-vert")?.src,
      "/asset/site/camera/fly-fest-oct2022/knobs-vert.jpg",
    );
    assert.equal(
      findCameraMediaInMarkdown(SAMPLE_GALLERY_MD, "knobs-wide")?.src,
      "/asset/site/camera/fly-fest-oct2022/knobs-wide.jpg",
    );
    assert.equal(
      findCameraMediaInMarkdown(SAMPLE_GALLERY_MD, "assets-cd-greta")?.src,
      "/asset/site/camera/fly-fest-oct2022/assets/cd-greta.png",
    );
    assert.equal(
      findCameraMediaInMarkdown(SAMPLE_GALLERY_MD, "assets-poster")?.src,
      "/asset/site/camera/fly-fest-oct2022/assets/poster.jpg",
    );
    assert.equal(findCameraMediaInMarkdown(SAMPLE_GALLERY_MD, "missing"), null);
  });

  it("renders gallery components with click-through darkroom links", async () => {
    const html = await renderSitePreviewHtml({
      site: getSiteKit("camera"),
      path: "demo-night-2-nov2025",
      title: "Demo Night 2",
      content: SAMPLE_GALLERY_MD,
      allNotes: [],
      origin: "https://jack.camera",
    });
    assert.ok(html.includes('href="/demo-night-2-nov2025/faiaz-pizza"'));
    assert.ok(html.includes('href="/demo-night-2-nov2025/knobs-vert"'));
    assert.ok(html.includes('href="/demo-night-2-nov2025/assets-cd-greta"'));
    assert.ok(html.includes("@gretaandthegoldfish"));
  });
});
