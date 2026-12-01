import { defineSitePlugin } from "@harrhy/teacms/plugins";

export const andrewRisoPlugin = defineSitePlugin({
  id: "andrew-riso",
  name: "Riso Image & Adornments",
  description:
    "Visual Riso duotone images with inline label badges, rotation, borders, and tape/frame/stamp/polaroid adornments.",
  defaultSites: ["andrew"],
  components: [
    {
      name: "RisoImage",
      label: "Riso Image & Label",
      description: "Image with optional Riso duotone tint, frame, and label",
      defaultProps: {
        src: "",
        alt: "",
        label: "",
        caption: "",
        adornment: "tape",
        riso: "true",
      },
    },
  ],
  cms: {
    pageInspector: {
      id: "riso-inspector",
      label: "Riso & Labels",
      render: () =>
        "Use + Insert → Riso Image & Label to place duotone photos with inline labels and tape/frame adornments.",
    },
  },
});
