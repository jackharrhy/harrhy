import {
  BinSurface,
  parseTexturePack,
  REFERENCE_ALPHA_MAP_LABELS,
  renderTextureRecipe,
  type BinblockLayer,
  type ImageLoader,
  type QuarterTurns,
  type TextureGroup,
  type TexturePack,
  type TextureRecipe,
} from "@harrhy/binblock";
import { Select, Tab, TabList, TabPanel, Tabs } from "@harrhy/ui/interactive";
import {
  Badge,
  Button,
  ButtonLink,
  Inline,
  Input,
  Notice,
  Panel,
  Range,
  Stack,
  Text,
} from "@harrhy/ui/native";
import { space } from "@harrhy/ui/styles";
import { createRoot, css, on, ref, type Handle } from "remix/component";

export interface SourceImageOption {
  src: string;
  label: string;
  group: string;
}

export const SOURCE_IMAGES: readonly SourceImageOption[] = [
  { src: "/textures/hall-brick.webp", label: "Hall Brick", group: "hall" },
  {
    src: "/textures/hall-floor-wood.webp",
    label: "Hall Wood Floor",
    group: "hall",
  },
  {
    src: "/textures/hall-green-wood.webp",
    label: "Hall Green Wainscot",
    group: "hall",
  },
  {
    src: "/textures/hall-trim-wood.webp",
    label: "Hall Trim Wood",
    group: "hall",
  },
  { src: "/textures/GURGUR/METAL.png", label: "Gurgur Metal", group: "garden" },
  {
    src: "/textures/GURGUR/CONCRETE.png",
    label: "Gurgur Concrete",
    group: "garden",
  },
  {
    src: "/textures/GURGUR/CAUTION.png",
    label: "Gurgur Caution",
    group: "garden",
  },
  {
    src: "/textures/GURGUR/DANGER.png",
    label: "Gurgur Danger",
    group: "garden",
  },
  { src: "/textures/GURGUR/WOOD.png", label: "Gurgur Wood", group: "garden" },
  { src: "/textures/GURGUR/STONE.png", label: "Gurgur Stone", group: "garden" },
  { src: "/textures/GURGUR/RAMP.png", label: "Gurgur Ramp", group: "garden" },
  {
    src: "/textures/GURGUR/RUBBER.png",
    label: "Gurgur Rubber",
    group: "garden",
  },
  { src: "/textures/GURGUR/DOOR.png", label: "Gurgur Door", group: "garden" },
  {
    src: "/textures/GURGUR/BUTTON.png",
    label: "Gurgur Button",
    group: "garden",
  },
  { src: "/textures/GURGUR/SKIP.png", label: "Gurgur Skip", group: "garden" },
  {
    src: "/textures/GURGUR/TRIGGER.png",
    label: "Gurgur Trigger",
    group: "garden",
  },
  {
    src: "/street/binblock/sidewalk.png",
    label: "Binblock Sidewalk",
    group: "street",
  },
  { src: "/street/binblock/road.png", label: "Binblock Road", group: "street" },
  {
    src: "/street/binblock/hall-brick.png",
    label: "Binblock Hall Brick",
    group: "street",
  },
  {
    src: "/street/binblock/hall-felt.png",
    label: "Binblock Hall Felt",
    group: "street",
  },
  {
    src: "/street/binblock/hall-trim.png",
    label: "Binblock Hall Trim",
    group: "street",
  },
  {
    src: "/street/binblock/garden-wall.png",
    label: "Binblock Garden Wall",
    group: "street",
  },
  {
    src: "/street/binblock/garden-glass.png",
    label: "Binblock Garden Glass",
    group: "street",
  },
  {
    src: "/street/binblock/surf-dark.png",
    label: "Binblock Surf Dark",
    group: "street",
  },
  {
    src: "/street/binblock/surf-orange.png",
    label: "Binblock Surf Orange",
    group: "street",
  },
  { src: "/street/binblock/lamp.png", label: "Binblock Lamp", group: "street" },
];

const imageSurfaceCache = new Map<string, Promise<BinSurface | null>>();

export const browserBinblockImageLoader: ImageLoader = (src, size) => {
  const key = `${src}@${size}`;
  const existing = imageSurfaceCache.get(key);
  if (existing) return existing;
  const promise = new Promise<BinSurface | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.addEventListener(
      "load",
      () => {
        const c = document.createElement("canvas");
        c.width = size;
        c.height = size;
        const ctx = c.getContext("2d");
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, size, size);
        const imgData = ctx.getImageData(0, 0, size, size);
        resolve(BinSurface.fromPixels(size, size, imgData.data));
      },
      { once: true },
    );
    img.addEventListener("error", () => resolve(null), { once: true });
    img.src = src;
  });
  imageSurfaceCache.set(key, promise);
  return promise;
};

const dockShellStyles = css({
  display: "flex",
  flexDirection: "column",
  height: "100%",
  overflow: "hidden",
});

const dockHeaderStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(1),
  padding: `${space(1.25)} ${space(1.5)}`,
  borderBottom: "1px solid var(--hui-line)",
});

const dockScrollStyles = css({
  flex: "1 1 auto",
  overflowY: "auto",
  padding: space(1.5),
});

const compactBtnStyles = css({
  minHeight: "28px",
  padding: `${space(0.5)} ${space(1.25)}`,
  fontSize: "0.78rem",
});

const galleryGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(6.25rem, 1fr))",
  gap: space(1.25),
});

const galleryCardStyles = css({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: space(0.75),
  padding: space(1),
  height: "auto",
  textAlign: "center",
});

const previewCanvasStyles = css({
  imageRendering: "pixelated",
  borderRadius: "var(--hui-radius, 4px)",
  border: "1px solid var(--hui-line)",
  background: "#0d0a08",
  display: "block",
});

const previewStageStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: space(2),
  padding: space(1.5),
});

const layerCardStyles = css({
  padding: space(1.25),
});

const colorInputStyles = css({
  width: "2.25rem",
  height: "1.75rem",
  padding: "2px",
  border: "1px solid var(--hui-line)",
  borderRadius: "var(--hui-radius, 4px)",
  background: "transparent",
  cursor: "pointer",
});

const imageTriggerStyles = css({
  width: "100%",
  justifyContent: "flex-start",
  gap: space(1.25),
  padding: `${space(0.75)} ${space(1)}`,
});

const imageThumbStyles = css({
  width: "28px",
  height: "28px",
  objectFit: "cover",
  imageRendering: "pixelated",
  borderRadius: "3px",
  border: "1px solid var(--hui-line)",
  flexShrink: 0,
});

const pickerGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(5.2rem, 1fr))",
  gap: space(1),
  maxHeight: "14rem",
  overflowY: "auto",
  paddingTop: space(1),
});

const pickerItemStyles = css({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: space(0.5),
  padding: space(0.75),
  height: "auto",
  fontSize: "0.7rem",
  textAlign: "center",
});

const pickerThumbStyles = css({
  width: "44px",
  height: "44px",
  objectFit: "cover",
  imageRendering: "pixelated",
  borderRadius: "3px",
  border: "1px solid var(--hui-line)",
});

const GROUP_OPTIONS = [
  { value: "street", label: "Street" },
  { value: "hall", label: "Pool Hall" },
  { value: "systems-garden", label: "Systems Garden" },
  { value: "surf", label: "Surf Arena" },
] as const;

const SIZE_OPTIONS = [
  { value: "32", label: "32 × 32" },
  { value: "64", label: "64 × 64" },
  { value: "128", label: "128 × 128" },
] as const;

const ALPHA_MAP_OPTIONS = REFERENCE_ALPHA_MAP_LABELS.map((label, idx) => ({
  value: String(idx),
  label: `${String(idx).padStart(2, "0")} · ${label}`,
}));

const ROTATE_OPTIONS = [
  { value: "0", label: "0°" },
  { value: "1", label: "90°" },
  { value: "2", label: "180°" },
  { value: "3", label: "270°" },
] as const;

const BLEND_OPTIONS = [
  { value: "over", label: "over" },
  { value: "mask", label: "mask" },
] as const;

const GRADIENT_ANGLE_OPTIONS = [
  { value: "90", label: "Vertical (90°)" },
  { value: "0", label: "Horizontal (0°)" },
  { value: "45", label: "Diag ↘ (45°)" },
  { value: "135", label: "Diag ↙ (135°)" },
  { value: "270", label: "Up (270°)" },
] as const;

function drawSurfaceToCanvas(
  canvas: HTMLCanvasElement,
  surface: BinSurface,
  tiled: boolean,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const off = document.createElement("canvas");
  off.width = surface.width;
  off.height = surface.height;
  const offCtx = off.getContext("2d");
  if (!offCtx) return;
  offCtx.putImageData(
    new ImageData(
      new Uint8ClampedArray(surface.data),
      surface.width,
      surface.height,
    ),
    0,
    0,
  );
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = false;
  if (!tiled) {
    ctx.drawImage(off, 0, 0, canvas.width, canvas.height);
    return;
  }
  const tileW = canvas.width / 3;
  const tileH = canvas.height / 3;
  for (let ty = 0; ty < 3; ty++) {
    for (let tx = 0; tx < 3; tx++) {
      ctx.drawImage(off, tx * tileW, ty * tileH, tileW, tileH);
    }
  }
}

function BinblockPreviewCanvas(
  handle: Handle<{
    recipe: TextureRecipe;
    width: number;
    height: number;
    tiled?: boolean;
    revision: number;
  }>,
) {
  let canvasEl: HTMLCanvasElement | null = null;
  let renderSeq = 0;

  function paint() {
    const el = canvasEl;
    if (!el) return;
    const { recipe, tiled = false } = handle.props;
    const seq = ++renderSeq;
    void renderTextureRecipe(recipe, browserBinblockImageLoader).then(
      (surf) => {
        if (seq !== renderSeq || !canvasEl) return;
        drawSurfaceToCanvas(canvasEl, surf, tiled);
      },
    );
  }

  return () => {
    const { width, height } = handle.props;
    queueMicrotask(paint);
    return (
      <canvas
        width={width}
        height={height}
        mix={[
          previewCanvasStyles,
          ref((el) => {
            canvasEl = el;
            paint();
          }),
        ]}
      />
    );
  };
}

function ImageSourcePicker(
  handle: Handle<{
    value: string;
    onSelect: (src: string) => void;
  }>,
) {
  let open = false;
  let query = "";

  return () => {
    const { value, onSelect } = handle.props;
    const current = SOURCE_IMAGES.find((img) => img.src === value) ?? {
      src: value,
      label: value.split("/").pop() ?? value,
      group: "custom",
    };
    const needle = query.trim().toLowerCase();
    const filtered = needle
      ? SOURCE_IMAGES.filter(
          (img) =>
            img.label.toLowerCase().includes(needle) ||
            img.src.toLowerCase().includes(needle) ||
            img.group.toLowerCase().includes(needle),
        )
      : SOURCE_IMAGES;

    return (
      <Stack>
        <Button
          variant="secondary"
          aria-expanded={open}
          mix={[
            imageTriggerStyles,
            on("click", () => {
              open = !open;
              handle.update();
            }),
          ]}
        >
          <img src={current.src} alt="" mix={imageThumbStyles} />
          <Stack>
            <Text>{current.label}</Text>
            <Text tone="muted">{current.src}</Text>
          </Stack>
        </Button>

        {open && (
          <Panel aria-label="Choose source image">
            <Stack>
              <Input
                type="search"
                value={query}
                placeholder="Search textures (brick, gurgur, street, wood…)"
                aria-label="Search source images"
                mix={on("input", (e) => {
                  query = (e.currentTarget as HTMLInputElement).value;
                  handle.update();
                })}
              />
              <div mix={pickerGridStyles}>
                {filtered.map((img) => (
                  <Button
                    key={img.src}
                    variant={img.src === value ? "primary" : "secondary"}
                    mix={[
                      pickerItemStyles,
                      on("click", () => {
                        onSelect(img.src);
                        open = false;
                        query = "";
                        handle.update();
                      }),
                    ]}
                  >
                    <img
                      src={img.src}
                      alt={img.label}
                      mix={pickerThumbStyles}
                    />
                    <span>{img.label}</span>
                  </Button>
                ))}
                {filtered.length === 0 && (
                  <Text tone="muted">No images match “{query}”.</Text>
                )}
              </div>
            </Stack>
          </Panel>
        )}
      </Stack>
    );
  };
}

export interface AuthorDockController {
  toggle(): void;
  setOpen(open: boolean): void;
  isOpen(): boolean;
}

export function createAuthorDock(
  root: HTMLElement,
  lifetime: AbortSignal,
): AuthorDockController {
  const dock = root.querySelector<HTMLElement>("#author-dock");
  if (!dock) {
    return {
      toggle() {},
      setOpen() {},
      isOpen: () => false,
    };
  }

  let open = false;
  let filterGroup: "all" | TextureGroup = "all";
  let pack: TexturePack = { version: 1, textures: [] };
  let selectedId: string | null = null;
  let dirty = false;
  let statusMessage = "";
  let revision = 0;
  let triggerUpdate: (() => void) | null = null;

  function notify() {
    revision += 1;
    triggerUpdate?.();
  }

  async function loadState() {
    try {
      const res = await fetch("/author/state", {
        signal: lifetime,
        cache: "no-store",
      });
      if (!res.ok) return;
      const body = (await res.json()) as { textures?: unknown };
      const parsed = parseTexturePack(body.textures);
      if (parsed) {
        pack = parsed;
        dirty = false;
        window.dispatchEvent(
          new CustomEvent("world-textures-updated", { detail: pack }),
        );
        notify();
      }
    } catch {
      // Ignore abort/network errors.
    }
  }

  async function savePack() {
    statusMessage = "Saving…";
    notify();
    try {
      const res = await fetch("/author/textures", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pack),
        signal: lifetime,
      });
      if (!res.ok) {
        statusMessage = `Save failed (HTTP ${res.status})`;
        notify();
        return;
      }
      dirty = false;
      statusMessage = "Saved to WorldAssetCell";
      window.dispatchEvent(
        new CustomEvent("world-textures-updated", { detail: pack }),
      );
      notify();
    } catch {
      statusMessage = "Save failed";
      notify();
    }
  }

  async function resetPack() {
    statusMessage = "Resetting…";
    notify();
    try {
      const res = await fetch("/author/reset", {
        method: "POST",
        signal: lifetime,
      });
      if (!res.ok) {
        statusMessage = `Reset failed (HTTP ${res.status})`;
        notify();
        return;
      }
      const body = (await res.json()) as { textures?: unknown };
      const parsed = parseTexturePack(body.textures);
      if (parsed) {
        pack = parsed;
        dirty = false;
        statusMessage = "Reset to repo defaults";
        window.dispatchEvent(
          new CustomEvent("world-textures-updated", { detail: pack }),
        );
        notify();
      }
    } catch {
      statusMessage = "Reset failed";
      notify();
    }
  }

  function setOpen(next: boolean) {
    open = next;
    dock!.hidden = !open;
    root.toggleAttribute("data-authoring", open);
    notify();
  }

  function AuthorDockApp(handle: Handle) {
    triggerUpdate = () => handle.update();

    return () => {
      const selected = selectedId
        ? (pack.textures.find((t) => t.id === selectedId) ?? null)
        : null;

      function mutateSelected(fn: (recipe: TextureRecipe) => void) {
        if (!selected) return;
        fn(selected);
        dirty = true;
        statusMessage = "Unsaved edits";
        notify();
      }

      const visible =
        filterGroup === "all"
          ? pack.textures
          : pack.textures.filter((t) => t.group === filterGroup);

      return (
        <div mix={dockShellStyles}>
          <Tabs defaultActiveTab="textures">
            <div mix={dockHeaderStyles}>
              <TabList aria-label="Authoring workspaces">
                <Tab name="textures">Textures</Tab>
                <Tab name="map">Map</Tab>
              </TabList>
              <Inline>
                <ButtonLink
                  href="/author/bundle.zip"
                  download="world-bundle.zip"
                  variant="secondary"
                  mix={compactBtnStyles}
                >
                  Export .zip
                </ButtonLink>
                <Button
                  variant="quiet"
                  mix={[compactBtnStyles, on("click", () => setOpen(false))]}
                >
                  Close
                </Button>
              </Inline>
            </div>

            <div mix={dockScrollStyles}>
              <TabPanel name="textures">
                {selected ? (
                  <Stack>
                    <Inline>
                      <Button
                        variant="secondary"
                        mix={[
                          compactBtnStyles,
                          on("click", () => {
                            selectedId = null;
                            notify();
                          }),
                        ]}
                      >
                        ← All Textures
                      </Button>
                      <Button
                        variant="primary"
                        mix={[
                          compactBtnStyles,
                          on("click", () => void savePack()),
                        ]}
                      >
                        Save
                      </Button>
                      <Badge>
                        {statusMessage || (dirty ? "Unsaved" : "Synced")}
                      </Badge>
                    </Inline>

                    <Panel mix={previewStageStyles}>
                      <Stack>
                        <BinblockPreviewCanvas
                          recipe={selected}
                          width={96}
                          height={96}
                          revision={revision}
                        />
                        <Text tone="muted">1× ({selected.size}px)</Text>
                      </Stack>
                      <Stack>
                        <BinblockPreviewCanvas
                          recipe={selected}
                          width={120}
                          height={120}
                          tiled
                          revision={revision}
                        />
                        <Text tone="muted">3×3 tiled</Text>
                      </Stack>
                    </Panel>

                    <Stack>
                      <Input
                        value={selected.label}
                        aria-label="Texture label"
                        placeholder="Texture name"
                        mix={on("input", (e) => {
                          const val = (e.currentTarget as HTMLInputElement)
                            .value;
                          mutateSelected((r) => {
                            r.label = val;
                          });
                        })}
                      />
                      <Inline>
                        <Select
                          key={`group-${selected.id}-${selected.group}`}
                          aria-label="Texture group"
                          options={GROUP_OPTIONS}
                          defaultValue={selected.group}
                          onValueChange={(val) =>
                            mutateSelected((r) => {
                              r.group = val as TextureGroup;
                            })
                          }
                        />
                        <Select
                          key={`size-${selected.id}-${selected.size}`}
                          aria-label="Texture size"
                          options={SIZE_OPTIONS}
                          defaultValue={String(selected.size)}
                          onValueChange={(val) =>
                            mutateSelected((r) => {
                              r.size = Number(val) as 32 | 64 | 128;
                            })
                          }
                        />
                      </Inline>
                    </Stack>

                    <Inline>
                      {(
                        [
                          "fill",
                          "image",
                          "alpha-map",
                          "linear-gradient",
                          "radial-gradient",
                        ] as const
                      ).map((kind) => (
                        <Button
                          key={kind}
                          variant="secondary"
                          mix={[
                            compactBtnStyles,
                            on("click", () =>
                              mutateSelected((r) => {
                                const layer: BinblockLayer =
                                  kind === "fill"
                                    ? {
                                        kind: "fill",
                                        color: "#5c4d3c",
                                        opacity: 1,
                                      }
                                    : kind === "image"
                                      ? {
                                          kind: "image",
                                          src: SOURCE_IMAGES[0]!.src,
                                          opacity: 1,
                                        }
                                      : kind === "alpha-map"
                                        ? {
                                            kind: "alpha-map",
                                            map: 8,
                                            opacity: 0.4,
                                          }
                                        : kind === "linear-gradient"
                                          ? {
                                              kind: "linear-gradient",
                                              from: "#403830",
                                              to: "#8a7a68",
                                              angle: 90,
                                              opacity: 0.8,
                                            }
                                          : {
                                              kind: "radial-gradient",
                                              inner: "#ffe08a",
                                              outer: "#2a221c",
                                              opacity: 0.8,
                                            };
                                r.layers.push(layer);
                              }),
                            ),
                          ]}
                        >
                          +{" "}
                          {kind === "linear-gradient"
                            ? "lg"
                            : kind === "radial-gradient"
                              ? "rg"
                              : kind}
                        </Button>
                      ))}
                    </Inline>

                    <Stack>
                      {selected.layers.map((layer, idx) => (
                        <Panel
                          key={`${selected.id}-layer-${idx}-${layer.kind}`}
                          mix={layerCardStyles}
                        >
                          <Stack>
                            <Inline>
                              <Badge>
                                {idx + 1}. {layer.kind}
                              </Badge>
                              <Button
                                variant="quiet"
                                disabled={idx === 0}
                                mix={[
                                  compactBtnStyles,
                                  on("click", () =>
                                    mutateSelected((r) => {
                                      if (idx === 0) return;
                                      const [item] = r.layers.splice(idx, 1);
                                      r.layers.splice(idx - 1, 0, item!);
                                    }),
                                  ),
                                ]}
                              >
                                ↑
                              </Button>
                              <Button
                                variant="quiet"
                                disabled={idx === selected.layers.length - 1}
                                mix={[
                                  compactBtnStyles,
                                  on("click", () =>
                                    mutateSelected((r) => {
                                      if (idx >= r.layers.length - 1) return;
                                      const [item] = r.layers.splice(idx, 1);
                                      r.layers.splice(idx + 1, 0, item!);
                                    }),
                                  ),
                                ]}
                              >
                                ↓
                              </Button>
                              <Button
                                variant="danger"
                                mix={[
                                  compactBtnStyles,
                                  on("click", () =>
                                    mutateSelected((r) => {
                                      r.layers.splice(idx, 1);
                                    }),
                                  ),
                                ]}
                              >
                                ×
                              </Button>
                            </Inline>

                            {layer.kind === "fill" && (
                              <Inline>
                                <Text tone="muted">Color</Text>
                                <input
                                  type="color"
                                  value={layer.color}
                                  aria-label="Fill color"
                                  mix={[
                                    colorInputStyles,
                                    on("input", (e) => {
                                      const val = (
                                        e.currentTarget as HTMLInputElement
                                      ).value;
                                      mutateSelected(() => {
                                        layer.color = val;
                                      });
                                    }),
                                  ]}
                                />
                              </Inline>
                            )}

                            {layer.kind === "image" && (
                              <Stack>
                                <ImageSourcePicker
                                  value={layer.src}
                                  onSelect={(src) =>
                                    mutateSelected(() => {
                                      layer.src = src;
                                    })
                                  }
                                />
                                <Inline>
                                  <Text tone="muted">Tint</Text>
                                  <input
                                    type="color"
                                    value={layer.tint ?? "#ffffff"}
                                    aria-label="Image tint color"
                                    mix={[
                                      colorInputStyles,
                                      on("input", (e) => {
                                        const val = (
                                          e.currentTarget as HTMLInputElement
                                        ).value;
                                        mutateSelected(() => {
                                          layer.tint = val;
                                          if (!layer.tintAmount) {
                                            layer.tintAmount = 0.5;
                                          }
                                        });
                                      }),
                                    ]}
                                  />
                                  <Range
                                    min="0"
                                    max="1"
                                    step="0.05"
                                    value={String(layer.tintAmount ?? 0)}
                                    aria-label="Tint amount"
                                    mix={on("input", (e) => {
                                      const val = Number(
                                        (e.currentTarget as HTMLInputElement)
                                          .value,
                                      );
                                      mutateSelected(() => {
                                        layer.tintAmount = val;
                                      });
                                    })}
                                  />
                                  <Text tone="muted">
                                    {Math.round((layer.tintAmount ?? 0) * 100)}%
                                  </Text>
                                </Inline>
                              </Stack>
                            )}

                            {layer.kind === "alpha-map" && (
                              <Inline>
                                <Select
                                  key={`map-${selected.id}-${idx}-${layer.map}`}
                                  aria-label="Reference alpha map"
                                  options={ALPHA_MAP_OPTIONS}
                                  defaultValue={String(layer.map)}
                                  onValueChange={(val) =>
                                    mutateSelected(() => {
                                      layer.map = Number(val);
                                    })
                                  }
                                />
                                <input
                                  type="color"
                                  value={
                                    layer.color ??
                                    (layer.map >= 9 ? "#ffffff" : "#000000")
                                  }
                                  aria-label="Alpha map color override"
                                  mix={[
                                    colorInputStyles,
                                    on("input", (e) => {
                                      const val = (
                                        e.currentTarget as HTMLInputElement
                                      ).value;
                                      mutateSelected(() => {
                                        layer.color = val;
                                      });
                                    }),
                                  ]}
                                />
                              </Inline>
                            )}

                            {layer.kind === "linear-gradient" && (
                              <Inline>
                                <input
                                  type="color"
                                  value={layer.from}
                                  aria-label="Gradient start color"
                                  mix={[
                                    colorInputStyles,
                                    on("input", (e) => {
                                      const val = (
                                        e.currentTarget as HTMLInputElement
                                      ).value;
                                      mutateSelected(() => {
                                        layer.from = val;
                                      });
                                    }),
                                  ]}
                                />
                                <input
                                  type="color"
                                  value={layer.to}
                                  aria-label="Gradient end color"
                                  mix={[
                                    colorInputStyles,
                                    on("input", (e) => {
                                      const val = (
                                        e.currentTarget as HTMLInputElement
                                      ).value;
                                      mutateSelected(() => {
                                        layer.to = val;
                                      });
                                    }),
                                  ]}
                                />
                                <Select
                                  key={`ang-${selected.id}-${idx}-${layer.angle}`}
                                  aria-label="Gradient angle"
                                  options={GRADIENT_ANGLE_OPTIONS}
                                  defaultValue={String(layer.angle)}
                                  onValueChange={(val) =>
                                    mutateSelected(() => {
                                      layer.angle = Number(val);
                                    })
                                  }
                                />
                              </Inline>
                            )}

                            {layer.kind === "radial-gradient" && (
                              <Inline>
                                <Text tone="muted">Inner</Text>
                                <input
                                  type="color"
                                  value={layer.inner}
                                  aria-label="Radial inner color"
                                  mix={[
                                    colorInputStyles,
                                    on("input", (e) => {
                                      const val = (
                                        e.currentTarget as HTMLInputElement
                                      ).value;
                                      mutateSelected(() => {
                                        layer.inner = val;
                                      });
                                    }),
                                  ]}
                                />
                                <Text tone="muted">Outer</Text>
                                <input
                                  type="color"
                                  value={layer.outer}
                                  aria-label="Radial outer color"
                                  mix={[
                                    colorInputStyles,
                                    on("input", (e) => {
                                      const val = (
                                        e.currentTarget as HTMLInputElement
                                      ).value;
                                      mutateSelected(() => {
                                        layer.outer = val;
                                      });
                                    }),
                                  ]}
                                />
                              </Inline>
                            )}

                            <Inline>
                              <Text tone="muted">Alpha</Text>
                              <Range
                                min="0"
                                max="1"
                                step="0.05"
                                value={String(layer.opacity ?? 1)}
                                aria-label="Layer opacity"
                                mix={on("input", (e) => {
                                  const val = Number(
                                    (e.currentTarget as HTMLInputElement).value,
                                  );
                                  mutateSelected(() => {
                                    layer.opacity = val;
                                  });
                                })}
                              />
                              <Text tone="muted">
                                {Math.round((layer.opacity ?? 1) * 100)}%
                              </Text>
                              {(layer.kind === "image" ||
                                layer.kind === "alpha-map") && (
                                <Select
                                  key={`rot-${selected.id}-${idx}-${layer.rotate ?? 0}`}
                                  aria-label="Layer rotation"
                                  options={ROTATE_OPTIONS}
                                  defaultValue={String(layer.rotate ?? 0)}
                                  onValueChange={(val) =>
                                    mutateSelected(() => {
                                      layer.rotate = Number(
                                        val,
                                      ) as QuarterTurns;
                                    })
                                  }
                                />
                              )}
                              <Select
                                key={`blend-${selected.id}-${idx}-${layer.blend ?? "over"}`}
                                aria-label="Layer blend mode"
                                options={BLEND_OPTIONS}
                                defaultValue={layer.blend ?? "over"}
                                onValueChange={(val) =>
                                  mutateSelected(() => {
                                    layer.blend = val as "over" | "mask";
                                  })
                                }
                              />
                            </Inline>
                          </Stack>
                        </Panel>
                      ))}
                    </Stack>
                  </Stack>
                ) : (
                  <Stack>
                    <Inline>
                      {(
                        [
                          "all",
                          "street",
                          "hall",
                          "systems-garden",
                          "surf",
                        ] as const
                      ).map((group) => (
                        <Button
                          key={group}
                          variant={
                            filterGroup === group ? "primary" : "secondary"
                          }
                          mix={[
                            compactBtnStyles,
                            on("click", () => {
                              filterGroup = group;
                              notify();
                            }),
                          ]}
                        >
                          {group}
                        </Button>
                      ))}
                    </Inline>
                    <Inline>
                      <Button
                        variant="primary"
                        mix={[
                          compactBtnStyles,
                          on("click", () => {
                            const id = `custom-${Date.now().toString(36)}`;
                            const created: TextureRecipe = {
                              id,
                              label: "New Binblock",
                              group:
                                filterGroup === "all" ? "street" : filterGroup,
                              size: 32,
                              layers: [
                                { kind: "fill", color: "#6a5a49", opacity: 1 },
                                { kind: "alpha-map", map: 8, opacity: 0.35 },
                              ],
                            };
                            pack.textures.push(created);
                            selectedId = id;
                            dirty = true;
                            notify();
                          }),
                        ]}
                      >
                        + New
                      </Button>
                      <Button
                        variant="secondary"
                        mix={[
                          compactBtnStyles,
                          on("click", () => void resetPack()),
                        ]}
                      >
                        Reset
                      </Button>
                      {statusMessage && <Badge>{statusMessage}</Badge>}
                    </Inline>

                    <div mix={galleryGridStyles}>
                      {visible.map((tex) => (
                        <Button
                          key={tex.id}
                          variant="secondary"
                          data-texture-id={tex.id}
                          mix={[
                            galleryCardStyles,
                            on("click", () => {
                              selectedId = tex.id;
                              notify();
                            }),
                          ]}
                        >
                          <BinblockPreviewCanvas
                            recipe={tex}
                            width={64}
                            height={64}
                            revision={revision}
                          />
                          <Text>{tex.label}</Text>
                          <Text tone="muted">
                            {tex.wadName ?? tex.streetTile ?? tex.group}
                          </Text>
                        </Button>
                      ))}
                    </div>
                  </Stack>
                )}
              </TabPanel>

              <TabPanel name="map">
                <Notice>
                  <Stack>
                    <Text>Map & Geometry (Coming next)</Text>
                    <Text tone="muted">
                      This tab will embed the Worldview brush editor directly
                      next to the live 3D room for fast fullbright edits and
                      one-click ericw-tools lightmap bakes.
                    </Text>
                    <Text tone="muted">
                      Run <code>pnpm --filter @harrhy/world run bake</code>{" "}
                      anytime to write live Celld edits back to{" "}
                      <code>apps/world/content/textures.json</code>.
                    </Text>
                  </Stack>
                </Notice>
              </TabPanel>
            </div>
          </Tabs>
        </div>
      );
    };
  }

  const remixRoot = createRoot(dock);
  remixRoot.render(<AuthorDockApp />);

  lifetime.addEventListener(
    "abort",
    () => {
      remixRoot.dispose();
    },
    { once: true },
  );

  window.addEventListener(
    "keydown",
    (e) => {
      const inInput = e
        .composedPath()
        .some(
          (target) =>
            target instanceof HTMLElement &&
            (target.isContentEditable ||
              target.matches("input, textarea, select, [role=textbox]")),
        );
      if ((e.key === "F2" || (e.key === "`" && !inInput)) && !e.repeat) {
        e.preventDefault();
        setOpen(!open);
      }
    },
    { signal: lifetime },
  );

  void loadState();

  return {
    toggle: () => setOpen(!open),
    setOpen,
    isOpen: () => open,
  };
}
