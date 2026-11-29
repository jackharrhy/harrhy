import { createChessModel } from "./chess-model";
import type { ChessState } from "../shared/chess-wire";
import { BALL_RADIUS, TABLE_HALF_WIDTH, TABLE_HALF_LENGTH } from "@harrhy/pool";
import { FELT_Y, RAIL_WIDTH, RAIL_TOP_Y } from "@harrhy/pool/table";
import * as THREE from "three/webgpu";
import {
  canvasTexture,
  createBallMaterials,
  createCue,
  createTable,
  cuePose,
  CUE_CONTACT_MS,
  walnutUrl,
} from "@harrhy/pool/presentation";
import type { PoolState } from "../shared/pool-wire";
import { UNITS_PER_METRE as scale } from "../shared/bsp-collision";
import { billboardAtlasPath } from "./player-billboard";
import { TablePresence, type LocalPlacement } from "./table-presence.ts";
import { fixtureOpacity } from "./fixture-visibility.ts";
import { createSurfacesLayer } from "./surfaces-layer.ts";
import type { HallSurfaceId } from "../shared/surfaces.ts";

function plaque(text: string, width: number) {
  const map = canvasTexture(768, 192, (ctx) => {
    ctx.fillStyle = "#20372b";
    ctx.fillRect(0, 0, 768, 192);
    ctx.strokeStyle = "#9c8452";
    ctx.lineWidth = 5;
    ctx.strokeRect(10, 10, 748, 172);
    ctx.fillStyle = "#e3d3a9";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "bold 68px Georgia, serif";
    ctx.fillText(text, 384, 99, 700);
  });
  const surface = new THREE.MeshStandardMaterial({ map, roughness: 0.92 });
  return new THREE.Mesh(new THREE.PlaneGeometry(width, width / 4), surface);
}

function tableStatus(text: string) {
  const map = canvasTexture(1024, 160, (ctx) => {
    ctx.fillStyle = "#e6d9bc";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "96px Georgia, serif";
    ctx.fillText(text, 512, 80, 960);
  });
  return new THREE.Mesh(
    new THREE.PlaneGeometry(1.85, 0.25),
    new THREE.MeshStandardMaterial({
      map,
      transparent: true,
      depthWrite: false,
      roughness: 1,
      opacity: 0.85,
    }),
  );
}

function formatPlaqueName(id: string) {
  if (id === "hall-table") return "Hall Table";
  if (id === "moss-table") return "Moss Table";
  return id
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export async function createTableLayer(
  canvas: HTMLCanvasElement,
  hallGeometry: THREE.BufferGeometry,
) {
  const layer = document.createElement("canvas");
  layer.className = "world-pool-layer";
  layer.setAttribute("aria-hidden", "true");
  layer.hidden = true;
  const renderer = new THREE.WebGPURenderer({
    canvas: layer,
    alpha: true,
    antialias: true,
  });
  renderer.setClearColor(0, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;
  try {
    await renderer.init();
  } catch (error) {
    renderer.dispose();
    throw error;
  }

  const scene = new THREE.Scene();
  scene.add(new THREE.AmbientLight(0xffce92, 0.38));
  scene.add(new THREE.HemisphereLight(0xffc98c, 0x523626, 1.25));
  const ballMaterials = createBallMaterials();
  const cueTemplate = createCue();
  const models = new Map<string, ReturnType<typeof makeTable>>();
  const tablePresence = new TablePresence(cueTemplate, (id) => {
    const model = models.get(id);
    if (model) model.table.light.shadow.needsUpdate = true;
  });
  function makeTable() {
    const table = createTable(ballMaterials, { walnutUrl });
    table.group.updateMatrixWorld(true);
    const fixtureBounds = table.fixtures.map(({ rig, visibility }) => {
      const bounds: THREE.Box3[] = [];
      rig.traverse((part) => {
        if (part instanceof THREE.Mesh)
          bounds.push(new THREE.Box3().setFromObject(part));
      });
      return { rig, visibility, bounds };
    });
    const tableLabel = plaque("Table", TABLE_HALF_WIDTH * 1.6);
    tableLabel.position.set(
      0,
      FELT_Y - 0.12,
      TABLE_HALF_LENGTH + RAIL_WIDTH + 0.005,
    );
    const statusSign = tableStatus("");
    statusSign.rotation.x = -Math.PI / 2;
    statusSign.scale.set(
      (TABLE_HALF_WIDTH * 1.8) / 1.85,
      (RAIL_WIDTH * 0.8) / 0.25,
      1,
    );
    statusSign.position.set(
      0,
      RAIL_TOP_Y + 0.004,
      -TABLE_HALF_LENGTH - RAIL_WIDTH / 2,
    );
    const cue = createCue();
    const guide = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(),
        new THREE.Vector3(),
      ]),
      new THREE.LineDashedMaterial({
        color: 0xf6e2b5,
        dashSize: 0.035,
        gapSize: 0.027,
        depthWrite: false,
      }),
    );
    const ghost = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_RADIUS, 16, 12),
      new THREE.MeshBasicMaterial({
        color: 0xecedcf,
        wireframe: true,
        transparent: true,
        opacity: 0.65,
      }),
    );
    table.group.add(cue, guide, ghost, tableLabel, statusSign);
    // Stand in for the standalone hall's warm fill at the cabinet sides.
    for (const side of [-1, 1]) {
      const fill = new THREE.PointLight(0xffb269, 11, 6, 2);
      fill.position.set(side * 2, 1.35, side * 1.75);
      table.group.add(fill);
    }
    scene.add(table.group);
    return {
      table,
      cue,
      guide,
      ghost,
      tableLabel,
      statusSign,
      fixtureBounds,
      lastLabel: "Table",
      lastStatus: "",
      lastToken: -1,
      stroke: undefined as
        | { at: number; ball: THREE.Vector3; yaw: number; power: number }
        | undefined,
    };
  }
  const chessModels = new Map<string, ReturnType<typeof createChessModel>>();
  // World keeps its BSP color pass. Reuse that geometry as an invisible depth
  // prepass in the aligned Three layer, so walls still hide the shared meshes.
  const depthMaterial = new THREE.MeshBasicMaterial({
    side: THREE.DoubleSide,
    colorWrite: false,
  });
  const depthHall = new THREE.Mesh(hallGeometry, depthMaterial);
  depthHall.renderOrder = -2;
  scene.add(depthHall);
  const atlas = new THREE.TextureLoader().load(billboardAtlasPath);
  atlas.minFilter = atlas.magFilter = THREE.NearestFilter;
  const depthSprites = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshBasicMaterial({
      side: THREE.DoubleSide,
      colorWrite: false,
      map: atlas,
      alphaTest: 0.45,
    }),
  );
  depthSprites.renderOrder = -1;
  depthSprites.frustumCulled = false;
  scene.add(depthSprites);

  // Authoritative south-wall exit doorway to Burger Street at (0, 0, 7.0).
  const streetDoor = new THREE.Group();
  streetDoor.name = "portal-hall-to-street";
  streetDoor.position.set(0, 0, 6.94);
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x4b2b18,
    roughness: 0.65,
    metalness: 0.12,
  });
  const panelMat = new THREE.MeshStandardMaterial({
    color: 0x1e140e,
    roughness: 0.85,
    emissive: new THREE.Color(0x2d1a08),
    emissiveIntensity: 0.35,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0xd8a24a,
    roughness: 0.35,
    metalness: 0.7,
    emissive: new THREE.Color(0x3a2406),
    emissiveIntensity: 0.25,
  });
  const jambGeo = new THREE.BoxGeometry(0.14, 2.36, 0.16);
  const leftJamb = new THREE.Mesh(jambGeo, frameMat);
  leftJamb.position.set(-0.78, 1.18, 0);
  const rightJamb = new THREE.Mesh(jambGeo, frameMat);
  rightJamb.position.set(0.78, 1.18, 0);
  const lintel = new THREE.Mesh(
    new THREE.BoxGeometry(1.7, 0.18, 0.16),
    frameMat,
  );
  lintel.position.set(0, 2.45, 0);
  const doorPanel = new THREE.Mesh(
    new THREE.BoxGeometry(1.42, 2.34, 0.06),
    panelMat,
  );
  doorPanel.position.set(0, 1.17, 0.03);
  const handle = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, 0.22, 0.06),
    trimMat,
  );
  handle.position.set(0.52, 1.05, -0.02);

  const signCanvas = document.createElement("canvas");
  signCanvas.width = 256;
  signCanvas.height = 72;
  const signCtx = signCanvas.getContext("2d");
  if (signCtx) {
    signCtx.fillStyle = "#22150d";
    signCtx.fillRect(0, 0, 256, 72);
    signCtx.strokeStyle = "#d8a24a";
    signCtx.lineWidth = 6;
    signCtx.strokeRect(4, 4, 248, 64);
    signCtx.fillStyle = "#fff1cf";
    signCtx.font = "bold 36px monospace";
    signCtx.textAlign = "center";
    signCtx.textBaseline = "middle";
    signCtx.fillText("STREET", 128, 38);
  }
  const signTexture = new THREE.CanvasTexture(signCanvas);
  const signMat = new THREE.MeshBasicMaterial({ map: signTexture });
  const signMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.98, 0.28), signMat);
  signMesh.position.set(0, 2.45, -0.09);
  signMesh.rotation.y = Math.PI;
  streetDoor.add(leftJamb, rightJamb, lintel, doorPanel, handle, signMesh);
  scene.add(streetDoor);

  const surfacesLayer = createSurfacesLayer(scene);

  canvas.after(layer);

  let spriteCapacity = 0;
  const cueForward = new THREE.Vector3(1, 0, 0);
  const cueAxis = new THREE.Vector3();
  function syncSprites(vertices: readonly number[], length: number) {
    const count = length / 8;
    depthSprites.visible = count > 0;
    if (!count) return;
    if (count > spriteCapacity) {
      spriteCapacity = 2 ** Math.ceil(Math.log2(count));
      depthSprites.geometry.dispose();
      depthSprites.geometry = new THREE.BufferGeometry();
      depthSprites.geometry.setAttribute(
        "position",
        new THREE.BufferAttribute(
          new Float32Array(spriteCapacity * 3),
          3,
        ).setUsage(THREE.DynamicDrawUsage),
      );
      depthSprites.geometry.setAttribute(
        "uv",
        new THREE.BufferAttribute(
          new Float32Array(spriteCapacity * 2),
          2,
        ).setUsage(THREE.DynamicDrawUsage),
      );
    }
    const positions = depthSprites.geometry.getAttribute("position");
    const uv = depthSprites.geometry.getAttribute("uv");
    for (let i = 0; i < count; i++) {
      const at = i * 8;
      positions.setXYZ(
        i,
        -vertices[at + 1]! / scale,
        vertices[at + 2]! / scale,
        -vertices[at]! / scale,
      );
      uv.setXY(i, vertices[at + 3]!, 1 - vertices[at + 4]!);
    }
    positions.needsUpdate = uv.needsUpdate = true;
    depthSprites.geometry.setDrawRange(0, count);
  }

  let lastDraw = 0;
  const localCam = new THREE.Vector3();
  const invTable = new THREE.Matrix4();

  return {
    graphics: (id: string) =>
      models.get(id)?.table.graphics ?? chessModels.get(id)?.group,
    doorGroup: () => streetDoor,
    setDoorHighlight(highlighted: boolean) {
      trimMat.emissiveIntensity = highlighted ? 1.15 : 0.25;
      panelMat.emissiveIntensity = highlighted ? 0.85 : 0.35;
    },
    surfaceObjects: () => surfacesLayer.objects(),
    setSurfaceHighlight: (id?: HallSurfaceId) =>
      surfacesLayer.setHighlighted(id),
    getSurfaceState: () => surfacesLayer.getState(),
    refreshSurfaces: () => surfacesLayer.refreshAll(),
    draw(
      camera: THREE.Camera,
      pools: readonly PoolState[],
      view: { tableId: string; aim?: number; power?: number } | undefined,
      vertices: readonly number[],
      spriteLength: number,
      chessGames: readonly ChessState[],
      selectedSquare?: string,
      self = "",
      localPlacement: LocalPlacement = null,
      roster: ReadonlyMap<string, string> = new Map(),
    ) {
      layer.hidden = false;
      const now = performance.now();
      const dt = lastDraw ? Math.min(0.1, (now - lastDraw) / 1000) : 0;
      lastDraw = now;
      for (const model of chessModels.values()) model.group.visible = false;
      for (const chess of chessGames) {
        let model = chessModels.get(chess.table.id);
        if (!model) {
          model = createChessModel(chess);
          scene.add(model.group);
          chessModels.set(chess.table.id, model);
        }
        model.group.visible = true;
        model.sync(
          chess,
          view?.tableId === chess.table.id ? selectedSquare : undefined,
        );
      }
      for (const model of models.values()) model.table.group.visible = false;
      if (layer.hidden) return;
      for (const pool of pools) {
        let model = models.get(pool.table.id);
        if (!model) {
          model = makeTable();
          models.set(pool.table.id, model);
          tablePresence.ensure(
            pool.table.id,
            model.table.group,
            model.table.balls[0]!,
          );
        }
        const { table, cue, guide, ghost } = model;
        if (pool.strike && model.lastToken !== pool.strike.turnToken) {
          model.lastToken = pool.strike.turnToken;
          model.stroke = {
            ...pool.strike,
            at: now,
            ball: table.balls[0].position.clone(),
          };
        }
        if (model.stroke && now - model.stroke.at > 2 * CUE_CONTACT_MS)
          model.stroke = undefined;
        table.group.visible = true;
        const { x: tableX, y: tableY, z: tableZ, yaw } = pool.table;
        table.group.position.set(tableX, tableY, tableZ);
        table.group.rotation.y = yaw;
        table.group.updateMatrixWorld(true);
        for (const mesh of table.balls) mesh.visible = false;
        for (const ball of pool.balls) {
          const mesh = table.balls[ball.id];
          if (!mesh) continue;
          mesh.visible = true;
          mesh.position.set(ball.x, ball.y, ball.z);
          mesh.quaternion.fromArray(ball.q);
        }

        // Update 3D plaque & table status sign.
        const botId = pool.bot?.id;
        const hasBotSeated = !!botId && pool.seats.includes(botId);
        const labelText = `${formatPlaqueName(pool.table.id)} · ${
          hasBotSeated
            ? "Moss (bot)"
            : pool.table.houseBot && pool.seats.length === 0
              ? "House bot"
              : `${pool.seats.length}/2`
        }`;
        if (model.lastLabel !== labelText) {
          const old = model.tableLabel;
          const next = plaque(labelText, TABLE_HALF_WIDTH * 1.6);
          next.position.copy(old.position);
          old.parent!.add(next);
          old.removeFromParent();
          (old.material.map as THREE.Texture | null)?.dispose();
          old.material.dispose();
          old.geometry.dispose();
          model.tableLabel = next;
          model.lastLabel = labelText;
        }
        const turnSeatIndex = pool.turn ? pool.seats.indexOf(pool.turn) : -1;
        const group = turnSeatIndex >= 0 ? pool.groups[turnSeatIndex] : null;
        const groupText = group
          ? `${group === "solid" ? "Solids" : "Stripes"} · ${pool.remaining[group]}`
          : "";
        const winnerName = pool.winner
          ? pool.winner === botId
            ? "Moss"
            : pool.winner === self
              ? "You"
              : (roster.get(pool.winner) ?? pool.winner.slice(0, 6))
          : "Opponent";
        const statusText =
          pool.phase === "waiting"
            ? pool.seats.length === 1
              ? "Waiting (1/2)"
              : formatPlaqueName(pool.table.id)
            : pool.phase === "finished"
              ? `${winnerName} wins`
              : pool.phase === "ball-in-hand"
                ? pool.turn === self
                  ? "Place cue ball"
                  : "Ball in hand"
                : pool.phase === "rolling"
                  ? ""
                  : pool.turn === self
                    ? groupText || "Your turn"
                    : groupText || "Open table";
        if (model.lastStatus !== statusText) {
          const old = model.statusSign;
          const next = tableStatus(statusText);
          next.position.copy(old.position);
          next.rotation.copy(old.rotation);
          next.scale.copy(old.scale);
          old.parent!.add(next);
          old.removeFromParent();
          (old.material.map as THREE.Texture | null)?.dispose();
          old.material.dispose();
          old.geometry.dispose();
          model.statusSign = next;
          model.lastStatus = statusText;
        }

        // Update pendant obstruction visibility; hide focused table's fixtures.
        invTable.copy(table.group.matrixWorld).invert();
        localCam.copy(camera.position).applyMatrix4(invTable);
        for (const fixture of model.fixtureBounds) {
          fixture.rig.visible = pool.table.id !== view?.tableId;
          const opacity = fixtureOpacity(fixture.bounds, localCam, {
            x: 0,
            z: 0,
          });
          fixture.visibility.value = THREE.MathUtils.damp(
            fixture.visibility.value,
            opacity,
            6,
            dt,
          );
          if (Math.abs(fixture.visibility.value - opacity) < 0.001)
            fixture.visibility.value = opacity;
        }

        const ball = table.balls[0];
        const local = view?.tableId === pool.table.id ? view : undefined;
        const aim =
          pool.phase === "aiming" && pool.turn === self
            ? local?.aim
            : undefined;
        cue.visible = aim !== undefined && ball.visible;
        ghost.visible = guide.visible = cue.visible;
        if (aim !== undefined && cue.visible) {
          const dx = Math.cos(aim),
            dz = Math.sin(aim);
          let distance = 6;
          for (const mesh of table.balls.slice(1))
            if (mesh.visible && mesh.position.y > FELT_Y) {
              const x = mesh.position.x - ball.position.x,
                z = mesh.position.z - ball.position.z;
              const along = x * dx + z * dz,
                across = x * dz - z * dx;
              if (along > 0 && Math.abs(across) < BALL_RADIUS * 2)
                distance = Math.min(
                  distance,
                  along - Math.sqrt((BALL_RADIUS * 2) ** 2 - across ** 2),
                );
            }
          for (const [position, direction, edge] of [
            [ball.position.x, dx, TABLE_HALF_WIDTH - BALL_RADIUS],
            [ball.position.z, dz, TABLE_HALF_LENGTH - BALL_RADIUS],
          ]) {
            if (Math.abs(direction) > 0.00001)
              distance = Math.min(
                distance,
                (Math.sign(direction) * edge - position) / direction,
              );
          }
          distance = Math.max(0, distance);
          ghost.position.set(
            ball.position.x + dx * distance,
            FELT_Y + BALL_RADIUS,
            ball.position.z + dz * distance,
          );
          const positions = guide.geometry.getAttribute("position");
          positions.setXYZ(0, ball.position.x, FELT_Y + 0.012, ball.position.z);
          positions.setXYZ(
            1,
            ball.position.x + dx * distance,
            FELT_Y + 0.012,
            ball.position.z + dz * distance,
          );
          positions.needsUpdate = true;
          guide.computeLineDistances();
          guide.frustumCulled = false;
        }
        const stroke = model.stroke;
        if (stroke || (cue.visible && aim !== undefined)) {
          cue.visible = true;
          if (stroke) guide.visible = ghost.visible = false;
          const progress = stroke
            ? Math.min(1, (now - stroke.at) / CUE_CONTACT_MS)
            : 0;
          const pose = cuePose(
            stroke?.ball ?? ball.position,
            stroke?.yaw ?? aim!,
            stroke ? stroke.power * (1 - progress) ** 2 : (local?.power ?? 0),
            progress === 1,
          );
          cue.position.fromArray(pose.position);
          cue.quaternion.setFromUnitVectors(
            cueForward,
            cueAxis.fromArray(pose.axis),
          );
        }
        table.light.shadow.needsUpdate = true;
      }
      tablePresence.update(pools, self, localPlacement, dt);
      if (layer.width !== canvas.width || layer.height !== canvas.height)
        renderer.setSize(canvas.width, canvas.height, false);
      syncSprites(vertices, spriteLength);
      renderer.render(scene, camera);
    },
    dispose() {
      surfacesLayer.dispose();
      tablePresence.dispose();
      cueTemplate.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          for (const mat of Array.isArray(object.material)
            ? object.material
            : [object.material])
            mat.dispose();
        }
      });
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      const textures = new Set<THREE.Texture>();
      scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        if (object.geometry !== hallGeometry) geometries.add(object.geometry);
        for (const material of Array.isArray(object.material)
          ? object.material
          : [object.material]) {
          materials.add(material);
          for (const value of Object.values(material))
            if (value instanceof THREE.Texture) textures.add(value);
        }
      });
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
      for (const texture of textures) texture.dispose();
      for (const { guide, table } of models.values()) {
        guide.geometry.dispose();
        guide.material.dispose();
        table.light.shadow.dispose();
      }
      for (const model of chessModels.values()) model.dispose();
      renderer.dispose();
      layer.remove();
    },
  };
}
