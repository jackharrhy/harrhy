import {
  GURGUR_AUDIO_ASSETS,
  GURGUR_MATERIAL_TEXTURES,
  GURGUR_SPRITE_ASSETS,
} from "../../shared/gurgur/assets";
import { PROTOCOL_VERSION } from "../../shared/gurgur/config";
import type {
  NetworkBodyState,
  NetworkObjectState,
  RuntimeId,
  Vec3,
} from "../../shared/gurgur/types";
import type {
  BundleLifecycleMessage,
  BundleWorldMessage,
} from "../../shared/gurgur/wire";
import type { WorldBundle } from "../../shared/gurgur/world";
import { loadBillboardLayout } from "../player-billboard";
import { WorldAudio } from "./audio";
import { WorldRenderer } from "./renderer";

export type BundleView = {
  setWorld(message: BundleWorldMessage): void;
  applyNetworkStates(
    states: readonly NetworkObjectState[],
    serverTick?: number,
  ): void;
  applyLocalStates(
    states: readonly NetworkObjectState[],
    reconciled?: boolean,
  ): void;
  releaseLocalState(id: RuntimeId, fallback?: NetworkBodyState): void;
  applyLifecycle(message: BundleLifecycleMessage): void;
  applyManipulationState(target: RuntimeId, local: boolean): void;
  setViewAngles(yaw: number, pitch: number): void;
  interactionTarget(): RuntimeId | null;
  updateAudio(listener: Vec3): void;
  unlockAudio(): Promise<void>;
  dispose(): void;
};

export async function createBundleView(
  canvas: HTMLCanvasElement,
  bundle: WorldBundle,
): Promise<BundleView> {
  const layout = await loadBillboardLayout();
  const audio = new WorldAudio(GURGUR_AUDIO_ASSETS);
  audio.setWorld(bundle);

  const renderer = new WorldRenderer(
    canvas,
    layout,
    () => {},
    () => {},
    GURGUR_MATERIAL_TEXTURES,
    GURGUR_SPRITE_ASSETS,
    false,
  );
  renderer.start();

  return {
    setWorld(message) {
      renderer.setLocalPlayer(message.playerId);
      renderer.setWorld({
        type: "world",
        protocolVersion: PROTOCOL_VERSION,
        worldEpoch: message.worldEpoch,
        bundle,
        runtimeEntities: message.runtimeEntities,
      });
      renderer.applyBootstrap(message.states, performance.now());
    },
    applyNetworkStates(states, serverTick) {
      const now = performance.now();
      if (serverTick !== undefined) renderer.updateClock(serverTick, now, 16);
      renderer.applyNetworkStates(states, now);
    },
    applyLocalStates(states, reconciled = false) {
      renderer.applyLocalStates(states, performance.now(), reconciled);
    },
    releaseLocalState(id, fallback) {
      renderer.releaseLocalState(id, fallback);
    },
    applyLifecycle(message) {
      renderer.applyLifecycle({
        type: "lifecycle",
        protocolVersion: PROTOCOL_VERSION,
        worldEpoch: message.worldEpoch,
        created: message.created,
        removed: message.removed,
      });
    },
    applyManipulationState(target, local) {
      renderer.applyManipulationState(target, local);
    },
    setViewAngles(yaw, pitch) {
      renderer.setViewAngles(yaw, pitch);
    },
    interactionTarget() {
      return renderer.interactionTarget();
    },
    updateAudio(listener) {
      audio.update(listener);
    },
    unlockAudio() {
      return audio.unlock();
    },
    dispose() {
      audio.dispose();
      renderer.dispose();
    },
  };
}
