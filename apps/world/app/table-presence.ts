import * as THREE from "three/webgpu";
import { BALL_RADIUS, canPlaceCueAt } from "@harrhy/pool";
import { FELT_Y } from "@harrhy/pool/table";
import { cuePose } from "@harrhy/pool/presentation";
import type { PoolState } from "../shared/pool-wire.ts";

export type LocalPlacement = {
  tableId: string;
  point: { x: number; z: number };
} | null;

const PLACEMENT_VALID_HEX = 0x4ade80;
const PLACEMENT_INVALID_HEX = 0xe34b44;

type Presence = {
  cue: THREE.Group;
  ghost: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  ball: THREE.Mesh;
  ballVisible: boolean;
  player: string | null;
  turnToken: number;
  angle: number;
  power: number;
  aiming: boolean;
  aimBall: { x: number; z: number };
};

export class TablePresence {
  private tables = new Map<string, Presence>();
  private axis = new THREE.Vector3();
  private cueAxis = new THREE.Vector3(1, 0, 0);
  private template: THREE.Group;
  private invalidateShadow: (tableId: string) => void;

  constructor(
    template: THREE.Group,
    invalidateShadow: (tableId: string) => void,
  ) {
    this.template = template;
    this.invalidateShadow = invalidateShadow;
  }

  ensure(id: string, group: THREE.Group, ball: THREE.Mesh) {
    if (this.tables.has(id)) return;
    const cue = this.template.clone(true);
    cue.name = "remote-cue";
    cue.visible = false;
    const ghost = new THREE.Mesh(
      ball.geometry,
      (ball.material as THREE.MeshStandardMaterial).clone(),
    );
    ghost.name = "placement-ghost";
    ghost.visible = false;
    ghost.castShadow = ghost.receiveShadow = true;
    group.add(cue, ghost);
    this.tables.set(id, {
      cue,
      ghost,
      ball,
      ballVisible: ball.visible,
      player: null,
      turnToken: -1,
      angle: 0,
      power: 0,
      aiming: false,
      aimBall: { x: 0, z: 0 },
    });
  }

  update(
    pools: readonly PoolState[],
    self: string,
    localPlacement: LocalPlacement,
    dt: number,
  ) {
    const blend = 1 - Math.exp(-12 * Math.max(0, dt));
    for (const [id, view] of this.tables) {
      const pool = pools.find((candidate) => candidate.table.id === id);
      const shooter = pool?.turn ?? null;
      const presence = pool?.cue;
      const fresh =
        !!presence &&
        (presence.at === undefined ||
          (pool ? pool.sampledAt - presence.at < 1200 : false));
      const remote =
        pool &&
        presence &&
        fresh &&
        presence.id !== self &&
        presence.id === shooter
          ? presence
          : null;
      const rawPlacement =
        pool?.phase === "ball-in-hand"
          ? shooter === self
            ? localPlacement?.tableId === id
              ? localPlacement.point
              : null
            : (remote?.placement ?? null)
          : null;
      const placement =
        rawPlacement &&
        Number.isFinite(rawPlacement.x) &&
        Number.isFinite(rawPlacement.z)
          ? rawPlacement
          : null;

      const wasPlacing = view.ghost.visible;
      const ballWasVisible = view.ball.visible;
      const previousX = view.ghost.position.x;
      const previousZ = view.ghost.position.z;
      view.ghost.visible = !!placement;
      if (placement && pool) {
        if (!wasPlacing) view.ballVisible = view.ball.visible;
        view.ball.visible = false;
        const snap =
          shooter === self ||
          !wasPlacing ||
          view.player !== shooter ||
          view.turnToken !== pool.turnToken ||
          !Number.isFinite(view.ghost.position.x) ||
          !Number.isFinite(view.ghost.position.z);
        view.ghost.position.x +=
          (placement.x - view.ghost.position.x) * (snap ? 1 : blend);
        view.ghost.position.z +=
          (placement.z - view.ghost.position.z) * (snap ? 1 : blend);
        view.ghost.position.y = FELT_Y + BALL_RADIUS;
        const valid = canPlaceCueAt(
          pool.balls,
          view.ghost.position.x,
          view.ghost.position.z,
        );
        view.ghost.material.color.setHex(
          valid ? PLACEMENT_VALID_HEX : PLACEMENT_INVALID_HEX,
        );
      } else if (wasPlacing) {
        view.ball.visible = pool
          ? pool.balls.some((b) => b.id === 0)
          : view.ballVisible;
      }
      if (
        wasPlacing !== view.ghost.visible ||
        ballWasVisible !== view.ball.visible ||
        (view.ghost.visible &&
          (previousX !== view.ghost.position.x ||
            previousZ !== view.ghost.position.z))
      ) {
        this.invalidateShadow(id);
      }

      const wasAiming = view.aiming;
      const finiteCue =
        !!remote &&
        Number.isFinite(remote.yaw) &&
        Number.isFinite(remote.power);
      view.aiming =
        finiteCue &&
        pool?.phase === "aiming" &&
        !remote.placement &&
        view.ball.visible;
      view.cue.visible = view.aiming;
      if (view.aiming && remote && pool) {
        if (
          !wasAiming ||
          view.player !== shooter ||
          view.turnToken !== pool.turnToken ||
          !Number.isFinite(view.angle) ||
          !Number.isFinite(view.power)
        ) {
          view.angle = remote.yaw;
          view.power = remote.power;
        } else {
          const delta = remote.yaw - view.angle;
          view.angle += Math.atan2(Math.sin(delta), Math.cos(delta)) * blend;
          view.power += (remote.power - view.power) * blend;
        }
        view.aimBall.x = view.ball.position.x;
        view.aimBall.z = view.ball.position.z;
        const pose = cuePose(view.aimBall, view.angle, view.power, false);
        view.cue.position.fromArray(pose.position);
        view.cue.quaternion.setFromUnitVectors(
          this.cueAxis,
          this.axis.fromArray(pose.axis),
        );
      }
      view.player = shooter;
      view.turnToken = pool?.turnToken ?? -1;
    }
  }

  dispose() {
    for (const [id, view] of this.tables) {
      if (view.ghost.visible) {
        view.ball.visible = view.ballVisible;
        this.invalidateShadow(id);
      }
      view.cue.removeFromParent();
      view.ghost.removeFromParent();
      view.ghost.material.dispose();
    }
    this.tables.clear();
  }
}
