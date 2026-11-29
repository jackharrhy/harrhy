import {
  TICK_MS,
  TICK_SECONDS,
  type InputCommand,
  type Pose,
} from "./protocol.ts";
import { moveStreetAndSlide } from "./street.ts";

const TURN = Math.PI * 2;
const MAX_FRAME_DT_MS = 100;
const MAX_TICKS_PER_FRAME = 4;
const ERROR_DECAY_RATE = 14;
const CAMERA_FOLLOW_RATE = 10;

export type StreetRenderSample = {
  x: number;
  z: number;
  yaw: number;
  cameraX: number;
  cameraY: number;
};

export function applyStreetPredictedCommand(
  pose: Pose,
  cmd: InputCommand,
): Pose {
  const moved = moveStreetAndSlide(pose, cmd, TICK_SECONDS);
  return {
    ...pose,
    x: moved.x,
    z: moved.z,
    yaw: cmd.yaw,
    pitch: cmd.pitch,
    ack: cmd.seq,
    velocityX: moved.vx,
    velocityZ: moved.vz,
    jumpHeld: cmd.jump,
  };
}

export function cleanMagentaPixel(
  r: number,
  g: number,
  b: number,
  a: number,
): [number, number, number, number] {
  // Strong pink/magenta chroma key (catches #ff00ff and anti-aliased pink border pixels)
  if (r > g + 35 && b > g + 35 && Math.abs(r - b) < 85) {
    return [0, 0, 0, 0];
  }
  if (r > 145 && b > 135 && g < 105 && b - g > 40) {
    return [0, 0, 0, 0];
  }
  // Soft despill for subtle pink edge pixels (human skin has r > g > b, never b > g + 15)
  if (b > g + 15 && r > g + 15) {
    const cleanB = Math.min(b, g + 10);
    const cleanR = Math.min(r, Math.round((r + g) * 0.5 + 18));
    return [cleanR, g, cleanB, a];
  }
  return [r, g, b, a];
}

export class StreetPredictor {
  private seq = 0;
  private pending: InputCommand[] = [];
  private prevPose?: Pose;
  private currPose?: Pose;
  private pendingCorrection?: Pose;
  private accumulatorMs = 0;
  private visualErrorX = 0;
  private visualErrorZ = 0;
  private cameraX = 0;
  private cameraY = 0;
  private cameraInitialized = false;

  reset(fallbackPose?: { x: number; z: number }, tilePx = 32): void {
    this.seq = 0;
    this.pending = [];
    this.prevPose = undefined;
    this.currPose = undefined;
    this.pendingCorrection = undefined;
    this.accumulatorMs = 0;
    this.visualErrorX = 0;
    this.visualErrorZ = 0;
    if (fallbackPose) {
      this.cameraX = fallbackPose.x * tilePx;
      this.cameraY = fallbackPose.z * tilePx;
      this.cameraInitialized = true;
    } else {
      this.cameraInitialized = false;
    }
  }

  seedPose(pose: Pose, tilePx = 32): void {
    this.prevPose = { ...pose };
    this.currPose = { ...pose };
    this.pending = [];
    this.pendingCorrection = undefined;
    this.accumulatorMs = 0;
    this.visualErrorX = 0;
    this.visualErrorZ = 0;
    this.cameraX = pose.x * tilePx;
    this.cameraY = pose.z * tilePx;
    this.cameraInitialized = true;
  }

  queueAuthoritativePose(pose: Pose, tilePx = 32): void {
    if (!this.currPose) {
      this.seedPose(pose, tilePx);
      return;
    }
    this.pendingCorrection = pose;
  }

  get currentPose(): Pose | undefined {
    return this.currPose;
  }

  get pendingCount(): number {
    return this.pending.length;
  }

  private reconcile(): void {
    if (!this.pendingCorrection || !this.currPose) return;
    const auth = this.pendingCorrection;
    this.pendingCorrection = undefined;
    this.pending = this.pending.filter((cmd) => cmd.seq > auth.ack);
    let reconciled: Pose = { ...auth };
    for (const cmd of this.pending) {
      reconciled = applyStreetPredictedCommand(reconciled, cmd);
    }
    const errX = this.currPose.x - reconciled.x;
    const errZ = this.currPose.z - reconciled.z;
    const drift = Math.hypot(errX, errZ);
    if (drift > 2.5) {
      // Large teleport/respawn: snap cleanly.
      this.prevPose = { ...reconciled };
      this.currPose = { ...reconciled };
      this.visualErrorX = 0;
      this.visualErrorZ = 0;
    } else if (drift > 0.002) {
      // Absorb small server discrepancy into smooth visual error instead of snapping.
      this.visualErrorX += errX;
      this.visualErrorZ += errZ;
      this.currPose = reconciled;
      if (this.prevPose) {
        this.prevPose = {
          ...this.prevPose,
          x: this.prevPose.x - errX,
          z: this.prevPose.z - errZ,
        };
      }
    }
  }

  /**
   * Advances the fixed-timestep simulation accumulator for a single render frame,
   * emitting 0..MAX_TICKS_PER_FRAME InputCommands via `onCommand`, and returns the
   * smoothly interpolated render position and camera coordinates.
   */
  advanceFrame(
    dtMs: number,
    sampleDirection: (pose: Pose) => { dx: number; dz: number },
    onCommand: (cmd: InputCommand) => void,
    options: { tilePx: number; deadzonePx: number; canSend: boolean },
  ): StreetRenderSample | null {
    if (!this.currPose) return null;
    const clampedDtMs = Math.max(0, Math.min(dtMs, MAX_FRAME_DT_MS));
    const dtSec = clampedDtMs / 1000;

    if (options.canSend) {
      this.reconcile();
      this.accumulatorMs += clampedDtMs;
      let ticks = 0;
      while (
        this.accumulatorMs >= TICK_MS &&
        ticks < MAX_TICKS_PER_FRAME
      ) {
        this.accumulatorMs -= TICK_MS;
        ticks += 1;
        this.prevPose = { ...this.currPose };
        const { dx, dz } = sampleDirection(this.currPose);
        let forward = 0;
        let yaw = this.currPose.yaw;
        if (dx !== 0 || dz !== 0) {
          const len = Math.hypot(dx, dz);
          const nx = dx / len;
          const nz = dz / len;
          forward = Math.min(1, len);
          yaw = Math.atan2(-nx, -nz) % TURN;
        }
        const cmd: InputCommand = {
          seq: ++this.seq,
          forward,
          strafe: 0,
          jump: false,
          yaw,
          pitch: 0,
        };
        this.pending.push(cmd);
        if (this.pending.length > 120) this.pending.shift();
        this.currPose = applyStreetPredictedCommand(this.currPose, cmd);
        onCommand(cmd);
      }
      if (ticks === MAX_TICKS_PER_FRAME && this.accumulatorMs > TICK_MS) {
        this.accumulatorMs = TICK_MS;
      }
    }

    // Exponentially decay any visual reconciliation error.
    const decay = Math.exp(-dtSec * ERROR_DECAY_RATE);
    this.visualErrorX *= decay;
    this.visualErrorZ *= decay;
    if (Math.hypot(this.visualErrorX, this.visualErrorZ) < 1e-4) {
      this.visualErrorX = 0;
      this.visualErrorZ = 0;
    }

    const prev = this.prevPose ?? this.currPose;
    const alpha = Math.max(0, Math.min(1, this.accumulatorMs / TICK_MS));
    const renderX =
      prev.x + (this.currPose.x - prev.x) * alpha + this.visualErrorX;
    const renderZ =
      prev.z + (this.currPose.z - prev.z) * alpha + this.visualErrorZ;

    const px = renderX * options.tilePx;
    const py = renderZ * options.tilePx;
    if (!this.cameraInitialized) {
      this.cameraX = px;
      this.cameraY = py;
      this.cameraInitialized = true;
    } else {
      let targetX = this.cameraX;
      let targetY = this.cameraY;
      const halfDz = options.deadzonePx / 2;
      if (px < this.cameraX - halfDz) targetX = px + halfDz;
      else if (px > this.cameraX + halfDz) targetX = px - halfDz;
      if (py < this.cameraY - halfDz) targetY = py + halfDz;
      else if (py > this.cameraY + halfDz) targetY = py - halfDz;
      const follow = 1 - Math.exp(-dtSec * CAMERA_FOLLOW_RATE);
      this.cameraX += (targetX - this.cameraX) * follow;
      this.cameraY += (targetY - this.cameraY) * follow;
    }

    return {
      x: renderX,
      z: renderZ,
      yaw: this.currPose.yaw,
      cameraX: this.cameraX,
      cameraY: this.cameraY,
    };
  }
}
