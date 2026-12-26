import { Button as UiButton } from "@harrhy/ui/native";
import { space } from "@harrhy/ui/styles";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MD2Loader } from "three/addons/loaders/MD2Loader.js";
import { MTLLoader } from "three/addons/loaders/MTLLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { clientEntry, css, on, ref, type Handle } from "remix/component";
import {
  monoTextStyle,
  smallButtonStyle,
  theme,
} from "../../views/artbin/styles.ts";
import {
  createRenderPerfTracker,
  reportClientError,
  type RenderPerfTracker,
} from "../client-telemetry.ts";
import { ASELoader } from "./loaders/ASELoader.ts";
import { MD5Loader } from "./loaders/MD5Loader.ts";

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

export type ModelFormat = "md2" | "md5mesh" | "ase" | "obj" | "gltf" | "glb";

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

export type ModelViewerProps = {
  modelUrl: string;
  textureUrl?: string;
  textures?: Array<{ name: string; url: string; path?: string }>;
  mtlUrl?: string;
  animUrls?: string[];
  resourceMap?: Record<string, string>;
  format: ModelFormat;
  height?: number;
};

interface AnimationInfo {
  names: string[];
  currentIndex: number;
  isPlaying: boolean;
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
                    try {
                      scene = new ModelScene(
                        element as HTMLCanvasElement,
                        height,
                      );
                    } catch (caught) {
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

class ModelScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private timer = new THREE.Timer();
  private animationFrameId: number | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private currentAction: THREE.AnimationAction | null = null;
  private resizeObserver: ResizeObserver;
  private clips: THREE.AnimationClip[] = [];
  private currentClipIndex = 0;
  private isPlaying = true;
  private perfTracker: RenderPerfTracker;

  onAnimationChange?: (info: AnimationInfo) => void;
  onLoadStart?: () => void;
  onLoadComplete?: () => void;
  onLoadError?: (error: string) => void;

  constructor(
    private canvas: HTMLCanvasElement,
    private height: number,
  ) {
    const initStart = performance.now();
    this.scene.background = new THREE.Color(0xf5f5f5);
    this.timer.connect(document);
    const container = canvas.parentElement ?? canvas;
    const width = container.clientWidth || 800;
    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 1_000);
    this.camera.position.set(0, 50, 100);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, canvas });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.perfTracker = createRenderPerfTracker({
      engine: "webgl",
      component: "artbin-model",
      canvas,
      gl: this.renderer.getContext(),
      initMs: performance.now() - initStart,
    });
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    this.controls.screenSpacePanning = false;
    this.controls.minDistance = 10;
    this.controls.maxDistance = 500;
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.6));
    const keyLight = new THREE.DirectionalLight(0xffffff, 0.8);
    keyLight.position.set(50, 100, 50);
    this.scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xffffff, 0.4);
    fillLight.position.set(-50, 50, -50);
    this.scene.add(fillLight);
    this.scene.add(new THREE.GridHelper(200, 20, 0xcccccc, 0xe0e0e0));
    this.resizeObserver = new ResizeObserver(([entry]) => {
      const nextWidth = entry?.contentRect.width ?? 0;
      if (!nextWidth) return;
      this.camera.aspect = nextWidth / this.height;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(nextWidth, this.height);
    });
    this.resizeObserver.observe(container);
    this.animate();
  }

  private animate = (timestamp?: number) => {
    this.animationFrameId = requestAnimationFrame(this.animate);
    this.timer.update(timestamp);
    this.mixer?.update(this.timer.getDelta());
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.perfTracker.recordFrame(timestamp);
  };

  async loadModel(
    url: string,
    format: ModelFormat,
    textureUrl?: string,
    mtlUrl?: string,
    animUrls?: string[],
    resourceMap?: Record<string, string>,
    textureOverridden = false,
  ) {
    const loadStart = performance.now();
    this.onLoadStart?.();
    this.clearModel();
    try {
      if (format === "md2") await this.loadMD2(url, textureUrl);
      else if (format === "md5mesh")
        await this.loadMD5(url, textureUrl, animUrls);
      else if (format === "ase") await this.loadASE(url, textureUrl);
      else if (format === "obj") {
        await this.loadOBJ(
          url,
          textureUrl,
          mtlUrl,
          resourceMap,
          textureOverridden,
        );
      } else await this.loadGLTF(url, resourceMap);
      this.perfTracker.setInitMs(performance.now() - loadStart);
      this.onLoadComplete?.();
    } catch (caught) {
      console.error("Model load error", caught);
      reportClientError(caught, { component: "artbin-model", source: url });
      this.onLoadError?.(
        caught instanceof Error ? caught.message : "Failed to load model",
      );
    }
  }

  private loadMD2(url: string, textureUrl?: string): Promise<void> {
    return new Promise((resolve, reject) => {
      new MD2Loader().load(
        url,
        (geometry) => {
          const material = textureUrl
            ? new THREE.MeshLambertMaterial({ map: loadTexture(textureUrl) })
            : new THREE.MeshLambertMaterial({
                color: 0x888888,
                flatShading: true,
              });
          const mesh = new THREE.Mesh(geometry, material);
          this.scene.add(mesh);
          this.fitModelToView(mesh);
          const clips = (
            geometry as THREE.BufferGeometry & {
              animations?: THREE.AnimationClip[];
            }
          ).animations;
          if (clips?.length) this.setupAnimations(clips, mesh);
          resolve();
        },
        undefined,
        reject,
      );
    });
  }

  private async loadMD5(url: string, textureUrl?: string, animUrls?: string[]) {
    const loader = new MD5Loader();
    const { mesh, skeleton } = await loader.loadMesh(url, textureUrl);
    this.scene.add(mesh);
    this.fitModelToView(mesh);
    const clips: THREE.AnimationClip[] = [];
    for (const animationUrl of animUrls ?? []) {
      try {
        clips.push(await loader.loadAnim(animationUrl, skeleton));
      } catch (caught) {
        console.warn(`Failed to load animation ${animationUrl}`, caught);
      }
    }
    if (clips.length) this.setupAnimations(clips, mesh);
  }

  private async loadASE(url: string, textureUrl?: string) {
    const group = await new ASELoader().load(url, textureUrl);
    this.scene.add(group);
    this.fitModelToView(group);
  }

  private loadOBJ(
    url: string,
    textureUrl?: string,
    mtlUrl?: string,
    resourceMap?: Record<string, string>,
    textureOverridden = false,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const manager = createAssetLoadingManager(url, resourceMap, mtlUrl);
      const loader = new OBJLoader(manager);
      const finish = (materials?: MTLLoader.MaterialCreator) => {
        if (materials && !textureOverridden) {
          materials.preload();
          loader.setMaterials(materials);
        }
        loader.load(
          url,
          (object) => {
            if (!materials || textureOverridden) {
              const texture = textureUrl ? loadTexture(textureUrl) : null;
              object.traverse((child) => {
                if (child instanceof THREE.Mesh) {
                  child.material = new THREE.MeshLambertMaterial(
                    texture
                      ? { map: texture }
                      : { color: 0x888888, flatShading: true },
                  );
                }
              });
            }
            this.scene.add(object);
            this.fitModelToView(object);
            resolve();
          },
          undefined,
          reject,
        );
      };
      if (!mtlUrl || textureOverridden) return finish();
      const materialLoader = new MTLLoader(manager);
      materialLoader.setResourcePath(
        mtlUrl.slice(0, mtlUrl.lastIndexOf("/") + 1),
      );
      materialLoader.load(mtlUrl, finish, undefined, () => finish());
    });
  }

  private loadGLTF(
    url: string,
    resourceMap?: Record<string, string>,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const manager = createAssetLoadingManager(url, resourceMap);
      new GLTFLoader(manager).load(
        url,
        (gltf) => {
          this.scene.add(gltf.scene);
          this.fitModelToView(gltf.scene);
          if (gltf.animations.length)
            this.setupAnimations(gltf.animations, gltf.scene);
          resolve();
        },
        undefined,
        reject,
      );
    });
  }

  private fitModelToView(object: THREE.Object3D) {
    const box = new THREE.Box3().setFromObject(object);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    object.position.sub(center);
    const maxDimension = Math.max(size.x, size.y, size.z);
    if (maxDimension > 0) object.scale.multiplyScalar(50 / maxDimension);
    this.camera.position.set(0, 30, 80);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  private setupAnimations(
    clips: THREE.AnimationClip[],
    target: THREE.Object3D,
  ) {
    this.clips = clips;
    this.mixer = new THREE.AnimationMixer(target);
    this.currentAction = this.mixer.clipAction(clips[0]!);
    this.currentAction.play();
    this.currentClipIndex = 0;
    this.isPlaying = true;
    this.notifyAnimationChange();
  }

  private notifyAnimationChange() {
    this.onAnimationChange?.({
      names: this.clips.map((clip) => clip.name),
      currentIndex: this.currentClipIndex,
      isPlaying: this.isPlaying,
    });
  }

  playAnimation(index: number) {
    if (!this.mixer || index < 0 || index >= this.clips.length) return;
    this.currentAction?.stop();
    this.currentAction = this.mixer.clipAction(this.clips[index]!);
    this.currentAction.play();
    this.currentClipIndex = index;
    this.isPlaying = true;
    this.notifyAnimationChange();
  }

  togglePlayPause() {
    if (!this.currentAction) return;
    this.currentAction.paused = !this.currentAction.paused;
    this.isPlaying = !this.currentAction.paused;
    this.notifyAnimationChange();
  }

  private clearModel() {
    this.mixer?.stopAllAction();
    this.mixer = null;
    this.currentAction = null;
    this.clips = [];
    this.currentClipIndex = 0;
    const removable: THREE.Object3D[] = [];
    for (const child of this.scene.children) {
      if (child instanceof THREE.Mesh || child instanceof THREE.Group)
        removable.push(child);
    }
    for (const object of removable) {
      this.scene.remove(object);
      disposeObject(object);
    }
  }

  dispose() {
    if (this.animationFrameId !== null)
      cancelAnimationFrame(this.animationFrameId);
    this.perfTracker.dispose();
    this.timer.dispose();
    this.resizeObserver.disconnect();
    this.clearModel();
    this.controls.dispose();
    this.renderer.dispose();
  }
}

function createAssetLoadingManager(
  primaryModelUrl: string,
  resourceMap?: Record<string, string>,
  companionMtlUrl?: string,
): THREE.LoadingManager | undefined {
  if (!resourceMap || Object.keys(resourceMap).length === 0) {
    return undefined;
  }
  const directUrls = new Set<string>([primaryModelUrl]);
  if (companionMtlUrl) directUrls.add(companionMtlUrl);
  for (const mapped of Object.values(resourceMap)) {
    directUrls.add(mapped);
  }

  const manager = new THREE.LoadingManager();
  manager.setURLModifier((requestedUrl) => {
    if (
      !requestedUrl ||
      requestedUrl.startsWith("blob:") ||
      requestedUrl.startsWith("data:") ||
      directUrls.has(requestedUrl)
    ) {
      return requestedUrl;
    }

    let cleanPath = requestedUrl;
    try {
      const parsed = new URL(
        requestedUrl,
        typeof window !== "undefined"
          ? window.location.origin
          : "https://artbin.local",
      );
      if (directUrls.has(`${parsed.pathname}${parsed.search}`)) {
        return requestedUrl;
      }
      cleanPath = decodeURIComponent(parsed.pathname);
    } catch {
      cleanPath = requestedUrl.split("?")[0] ?? requestedUrl;
    }

    const normalized = cleanPath
      .replaceAll("\\", "/")
      .replace(/^\/media\/[^/]+\//, "")
      .replace(/^\.\/+/, "")
      .replace(/^\/+/, "")
      .toLowerCase();

    if (resourceMap[normalized]) {
      return resourceMap[normalized]!;
    }
    const basename = normalized.split("/").pop() ?? normalized;
    if (basename && resourceMap[basename]) {
      return resourceMap[basename]!;
    }
    return requestedUrl;
  });
  return manager;
}

function loadTexture(url: string): THREE.Texture {
  const texture = new THREE.TextureLoader().load(url);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function disposeObject(object: THREE.Object3D) {
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.geometry.dispose();
    const materials = Array.isArray(child.material)
      ? child.material
      : [child.material];
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) value.dispose();
      }
      material.dispose();
    }
  });
}
