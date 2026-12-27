import { defineSitePlugin } from "@harrhy/teacms/plugins";

export const cameraPlugin = defineSitePlugin({
  id: "camera",
  name: "Camera Galleries",
  description:
    "Full-viewport photo gallery sections, paired spreads, artist cards, banners, and darkroom EXIF detail views.",
  defaultSites: ["camera"],
  components: [
    {
      name: "CameraPhoto",
      label: "Gallery Photo",
      description:
        "Full-viewport gallery photo with click-through darkroom EXIF view",
      defaultProps: {
        key: "photo-1",
        small: "",
        full: "",
        alt: "",
        exif: "",
        variant: "default",
      },
    },
    {
      name: "CameraPair",
      label: "Gallery Photo Pair",
      description: "Two gallery photos displayed side-by-side",
      defaultProps: {
        variant: "knobs",
        leftKey: "",
        leftSmall: "",
        leftFull: "",
        rightKey: "",
        rightSmall: "",
        rightFull: "",
      },
    },
    {
      name: "CameraCard",
      label: "Artist CD Card",
      description: "Spinning CD artwork card with artist link",
      defaultProps: {
        key: "",
        src: "",
        href: "",
        label: "",
      },
    },
    {
      name: "CameraBanner",
      label: "Gallery Banner / Notice",
      description: "Gallery header card, download notice, or divider",
      defaultProps: {
        variant: "demo-night-header",
        title: "",
        body: "",
      },
    },
  ],
  cms: {
    pageInspector: {
      id: "camera-inspector",
      label: "Camera Galleries",
      render: () =>
        "Use + Insert > Gallery Photo / Gallery Photo Pair / Artist CD Card / Gallery Banner to compose full-viewport galleries. Clicking any photo opens its /<gallery>/<key> darkroom EXIF page.",
    },
  },
});
