import { createCaptureLog, followLab } from "../capture/index.ts";
import {
  createCommandService,
  createRegistry,
  isLineError,
  type ExecData,
  VERBS,
} from "../commands/index.ts";
import {
  clockHz,
  createStore,
  initialState,
  selectNames,
} from "../model/index.ts";
import {
  createRuntime,
  sweepDisks,
  type DistroManifest,
  type Engine,
} from "../runtime/index.ts";

export const nodes = ["node1", "node2", "node3"] as const;
export type NodeName = (typeof nodes)[number];

export async function openLab() {
  const response = await fetch("distros/distros.json");
  if (!response.ok)
    throw new Error(
      "Could not load the local Alpine image manifest. Rebuild the lab.",
    );
  const manifest: DistroManifest = await response.json();
  const started = performance.now();
  const now = () => performance.now() - started;
  await sweepDisks(() => true);
  let engine: Engine;
  const store = createStore(
    initialState([{ name: "alpine", label: "Alpine" }], {
      width: 900,
      height: 600,
    }),
    (effect) => engine.run(effect),
    (flush: () => void) => setTimeout(() => flush(), 0),
  );
  const capture = createCaptureLog({
    schedule: (flush: () => void) => setTimeout(() => flush(), 0),
    now,
    names: () => selectNames(store.state),
  });
  engine = createRuntime({ store, capture, manifest, now, announce: () => {} });
  const unfollow = followLab(capture, store);
  engine.run({ type: "clock", hz: clockHz(store.state) });
  const registry = createRegistry(
    {
      state: () => store.state,
      dispatch: store.dispatchCommand,
      until: store.until,
      now,
      carried: engine.reads.carried,
      switches: { ...engine.reads, now },
      capture,
      download: () => {
        throw new Error("Downloads are disabled in Clank Lab.");
      },
      exec: engine.exec,
      files: engine.files,
    },
    VERBS.filter(({ name }) =>
      ["mkswitch", "spawn", "link", "exec"].includes(name),
    ),
  );
  const commands = createCommandService({ registry, store, openBar: () => {} });

  async function run(line: string, signal = AbortSignal.timeout(45_000)) {
    const result = await commands.run(line, "button", signal);
    if (isLineError(result)) throw new Error(result.message);
    if (result.kind === "failed") throw new Error(result.error.message);
    return result;
  }

  return {
    store,
    now,
    screen(name: NodeName) {
      const session = store.state.machines[name]?.sessions[0];
      return session && engine.screens.get(session);
    },
    async boot() {
      const signal = AbortSignal.timeout(120_000);
      await run("mkswitch control", signal);
      for (const index of nodes.keys()) {
        const host = 11 + index;
        await run(
          `spawn 1 alpine --no-gateway --nics 2 --net switch0,control --addr 10.88.0.${host}/24,10.89.0.${host}/24`,
          signal,
        );
      }
      await store.until(
        (state) =>
          nodes.every((name) => {
            const machine = state.machines[name];
            if (!machine) return false;
            if (machine.life.phase === "failed")
              throw new Error(`${name}: ${machine.life.reason}`);
            return (
              machine.life.phase === "ready" &&
              state.sessions[machine.sessions[0]]?.shell === "prompt"
            );
          }),
        signal,
      );
    },
    async link(up: boolean) {
      await run(`link ${up ? "up" : "down"} node3:eth1`);
    },
    async exec(name: NodeName, command: string) {
      const result = await run(`exec ${name} -- ${command}`);
      const data = result.data as ExecData;
      if (!data.ran[0]) throw new Error(`${name} did not run the command.`);
      return data.ran[0];
    },
    dispose() {
      unfollow();
      engine.dispose();
    },
  };
}

export type Lab = Awaited<ReturnType<typeof openLab>>;
