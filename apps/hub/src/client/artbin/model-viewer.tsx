import { Button as UiButton } from "@harrhy/ui/native";
import { space } from "@harrhy/ui/styles";
import { clientEntry, css, on, ref, type Handle } from "remix/component";
import type {
  ModelFormat,
  ModelViewerProps,
} from "../../shared/artbin-viewer-types.ts";
import {
  monoTextStyle,
  smallButtonStyle,
  theme,
} from "../../views/artbin/styles.ts";
import { reportClientError } from "../client-telemetry.ts";
import type { AnimationInfo, ModelScene } from "./model-viewer-scene.ts";

const ARTBIN_CLIENT_MODULE_URL = "/assets/artbin-client.js";

const dangerTextStyle = css({ color: theme.color.danger });

const rootStyle = css({ width: "100%" });
const stageStyle = css({ position: "relative" });
const viewportStyle = css({
  background: theme.color.hover,
  overflow: "hidden",
  width: "100%",
});
const canvasStyle = css({ display: "block", height: "100%", width: "100%" });
const statusOverlayStyle = css({
  alignItems: "center",
  background: "rgba(245, 245, 245, 0.9)",
  display: "flex",
  inset: 0,
  justifyContent: "center",
  position: "absolute",
});
const statusHeadingStyle = css({
  color: theme.color.muted,
  fontSize: "1.5rem",
});
const errorBlockStyle = css({ textAlign: "center" });
const errorHeadingStyle = css({ fontSize: "1.5rem", marginBottom: space(1) });
const errorDetailStyle = css({ fontSize: "0.875rem" });
const animationBarStyle = css({
  alignItems: "center",
  background: "rgba(255, 255, 255, 0.9)",
  bottom: "0.625rem",
  display: "flex",
  fontSize: "0.8125rem",
  gap: space(1),
  left: "0.625rem",
  padding: space(1),
  position: "absolute",
  right: "0.625rem",
  "& select": {
    background: theme.color.background,
    border: `1px solid ${theme.color.borderLight}`,
    color: theme.color.text,
    flex: "1",
    fontSize: "0.8125rem",
    padding: space(0.5),
  },
});
const animationButtonStyle = css({ borderColor: theme.color.borderLight });
const animationCountStyle = css({
  color: theme.color.muted,
  fontSize: "0.75rem",
});
const instructionsStyle = css({
  background: "rgba(255, 255, 255, 0.8)",
  color: theme.color.faint,
  fontSize: "0.6875rem",
  padding: `${space(0.5)} ${space(1)}`,
  position: "absolute",
  right: "0.625rem",
  top: "0.625rem",
});
const textureBarStyle = css({
  alignItems: "center",
  background: theme.color.background,
  borderTop: `1px solid ${theme.color.subtle}`,
  display: "flex",
  fontSize: "0.8125rem",
  gap: space(1),
  padding: space(1),
  "& select": {
    background: theme.color.background,
    border: `1px solid ${theme.color.borderLight}`,
    color: theme.color.text,
    flex: "1",
    fontSize: "0.8125rem",
    padding: space(0.5),
  },
});
const textureLabelStyle = css({ color: theme.color.muted });

const MODEL_FORMAT_MAP: Readonly<Record<string, ModelFormat>> = {
  md2: "md2",
  md5mesh: "md5mesh",
  ase: "ase",
  obj: "obj",
  gltf: "gltf",
  glb: "glb",
};

export function getModelFormat(filename: string): ModelFormat | null {
  const base = filename.split(/[/\\]/).pop() ?? filename;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return null;
  const ext = base.slice(dot + 1).toLowerCase();
  return MODEL_FORMAT_MAP[ext] ?? null;
}

export const ModelViewer = clientEntry(
  `${ARTBIN_CLIENT_MODULE_URL}#ModelViewer`,
  function ModelViewer(handle: Handle<ModelViewerProps>) {
    let scene: ModelScene | null = null;
    let loading = true;
    let error: string | null = null;
    let animation: AnimationInfo | null = null;
    let selectedTexture = handle.props.textureUrl;
    let textureOverridden = false;

    async function load() {
      if (!scene) return;
      loading = true;
      error = null;
      animation = null;
      await handle.update();
      await scene.loadModel(
        handle.props.modelUrl,
        handle.props.format,
        selectedTexture,
        handle.props.mtlUrl,
        handle.props.animUrls,
        handle.props.resourceMap,
        textureOverridden,
      );
    }

    return () => {
      const height = handle.props.height ?? 400;
      return (
        <div mix={rootStyle}>
          <div mix={stageStyle}>
            <div mix={viewportStyle} style={{ height: `${height}px` }}>
              <canvas
                mix={[
                  canvasStyle,
                  ref((element, signal) => {
                    if (import.meta.env.SSR) return;
                    void (async () => {
                      try {
                        const { ModelScene: SceneClass } =
                          await import("./model-viewer-scene.ts");
                        if (signal.aborted) return;
                        scene = new SceneClass(
                          element as HTMLCanvasElement,
                          height,
                        );
                      } catch (caught) {
                        if (signal.aborted) return;
                        reportClientError(caught, {
                          component: "artbin-model",
                          source: handle.props.modelUrl,
                        });
                        loading = false;
                        error =
                          caught instanceof Error
                            ? caught.message
                            : "Failed to initialize WebGL viewer";
                        void handle.update();
                        return;
                      }
                      scene.onLoadStart = () => {
                        loading = true;
                        error = null;
                        handle.update();
                      };
                      scene.onLoadComplete = () => {
                        loading = false;
                        handle.update();
                      };
                      scene.onLoadError = (message) => {
                        loading = false;
                        error = message;
                        handle.update();
                      };
                      scene.onAnimationChange = (info) => {
                        animation = info;
                        handle.update();
                      };
                      signal.addEventListener("abort", () => {
                        scene?.dispose();
                        scene = null;
                      });
                      void load();
                    })();
                  }),
                ]}
              />
            </div>
            {loading ? (
              <div mix={statusOverlayStyle}>
                <div mix={statusHeadingStyle}>Loading model...</div>
              </div>
            ) : null}
            {error ? (
              <div mix={statusOverlayStyle}>
                <div mix={[errorBlockStyle, dangerTextStyle]}>
                  <div mix={errorHeadingStyle}>Failed to load model</div>
                  <div mix={errorDetailStyle}>{error}</div>
                </div>
              </div>
            ) : null}
            {!loading && !error && animation?.names.length ? (
              <div
                mix={[
                  animationBarStyle,
                  ref((element, signal) => {
                    (element as unknown as HTMLElement).addEventListener(
                      "change",
                      (event) => {
                        if (!(event.target instanceof HTMLSelectElement))
                          return;
                        scene?.playAnimation(
                          Number.parseInt(event.target.value, 10),
                        );
                      },
                      { signal },
                    );
                  }),
                ]}
              >
                <UiButton
                  type="button"
                  mix={[
                    smallButtonStyle,
                    monoTextStyle,
                    animationButtonStyle,
                    on("click", () => scene?.togglePlayPause()),
                  ]}
                >
                  {animation.isPlaying ? "Pause" : "Play"}
                </UiButton>
                <select aria-label="Animation" value={animation.currentIndex}>
                  {animation.names.map((name, index) => (
                    <option key={`${name}-${index}`} value={index}>
                      {name || `Animation ${index + 1}`}
                    </option>
                  ))}
                </select>
                <span mix={animationCountStyle}>
                  {animation.names.length} animation
                  {animation.names.length === 1 ? "" : "s"}
                </span>
              </div>
            ) : null}
            {!loading && !error ? (
              <div mix={instructionsStyle}>Drag to rotate. Scroll to zoom.</div>
            ) : null}
          </div>
          {(handle.props.textures?.length ?? 0) > 1 ? (
            <div
              mix={[
                textureBarStyle,
                ref((element, signal) => {
                  (element as unknown as HTMLElement).addEventListener(
                    "change",
                    (event) => {
                      if (!(event.target instanceof HTMLSelectElement)) return;
                      selectedTexture = event.target.value || undefined;
                      textureOverridden = true;
                      void handle.update().then(() => load());
                    },
                    { signal },
                  );
                }),
              ]}
            >
              <label htmlFor={`${handle.id}-texture`} mix={textureLabelStyle}>
                Texture:
              </label>
              <select id={`${handle.id}-texture`} value={selectedTexture ?? ""}>
                <option value="">None</option>
                {handle.props.textures?.map((texture) => (
                  <option key={texture.url} value={texture.url}>
                    {texture.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>
      );
    };
  },
);
