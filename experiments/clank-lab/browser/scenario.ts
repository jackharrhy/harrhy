import type { Lab, NodeName } from "./unlab.ts";

export type Trace = { source: string; title: string; detail: string };
export type ProviderStatus = {
  provider: 1 | 2;
  expiresAt: number;
  stoppedAt: number | null;
  lastEnqueueAt: number | null;
  lastSeq: number;
  clientReceived: number;
  stopReason: "revoked" | "expired" | "delivery-failed" | null;
  authorityReach: "unknown" | "reachable" | "unreachable";
  reconnectConfirmed?: boolean;
};

const entry = "/opt/clank/guest.mjs";
const authority = "ws://10.89.0.11:8080";
const clientLog = "/tmp/clank-stream.log";
const titles: Record<string, string> = {
  "lease-issued": "Lease issued",
  streaming: "Both provider streams active",
  "partition-observed":
    "Provider 2 cannot reach the authority; frames still arrive",
  "revocation-committed": "Revocation committed at authority",
  "provider-stopped": "Provider stopped enqueuing",
  "both-stopped": "Both provider streams stopped",
  "reconnected-no-resume":
    "Authority reconnect confirmed; stream did not resume",
  complete: "Guest checks complete",
};

async function launch(
  lab: Lab,
  name: NodeName,
  listeners: string[],
  ready: string,
) {
  const result = await lab.exec(
    name,
    `${listeners.join(" ")} for i in $(seq 1 20); do ${ready} && break; sleep 1; done; ${ready}`,
  );
  if (result.exitCode !== 0)
    throw new Error(
      `${name} did not report listener readiness. Check its guest terminal.`,
    );
}

export async function prepareScenario(
  lab: Lab,
  record: (event: Trace) => void,
) {
  await Promise.all([
    launch(
      lab,
      "node1",
      [
        `node ${entry} authority 10.89.0.11 8080 /tmp/clank-authority.sqlite </dev/null >/tmp/clank-authority.log 2>&1 &`,
        `node ${entry} provider 10.88.0.11 8081 /tmp/clank-provider.sqlite ${authority} </dev/null >/tmp/clank-provider.log 2>&1 &`,
      ],
      "grep '^CLANK_READY ' /tmp/clank-authority.log && grep '^CLANK_READY ' /tmp/clank-provider.log",
    ),
    launch(
      lab,
      "node3",
      [
        `node ${entry} provider 10.88.0.13 8081 /tmp/clank-provider.sqlite ${authority} </dev/null >/tmp/clank-provider.log 2>&1 &`,
      ],
      "grep '^CLANK_READY ' /tmp/clank-provider.log",
    ),
  ]);
  record({
    source: "Guest processes",
    title: "Listeners ready",
    detail:
      "Client streams use switch0. Authority traffic uses a separate virtual switch.",
  });

  const client = (command: string) => lab.exec("node2", command);

  return async function run(update: (status: ProviderStatus) => void) {
    await client(
      `(timeout 105 node ${entry} client ${authority} ws://10.88.0.11:8081 ws://10.88.0.13:8081; echo CLANK_EXIT $?) </dev/null >${clientLog} 2>&1 &`,
    );
    let processed = 0;
    let cut = false;
    let restored = false;
    let complete = false;
    const deadline = performance.now() + 110_000;
    try {
      while (performance.now() < deadline) {
        const result = await client(`cat ${clientLog}`);
        if (result.exitCode !== 0 || result.truncated)
          throw new Error("Could not read the complete guest stream evidence.");
        const lines = result.output
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line.startsWith("CLANK_EVIDENCE "));
        for (const line of lines.slice(processed)) {
          const { step, ...facts } = JSON.parse(
            line.slice("CLANK_EVIDENCE ".length),
          );
          const snapshots: ProviderStatus[] = facts.providers ?? [];
          for (const snapshot of snapshots)
            update({
              ...snapshot,
              reconnectConfirmed:
                snapshot.provider === 2 &&
                (step === "reconnected-no-resume" || step === "complete"),
            });
          if (Object.hasOwn(titles, step)) {
            const { providers: _, ...rest } = facts;
            const detail = [
              ...Object.entries(rest).map(
                ([key, value]) => `${key}: ${JSON.stringify(value)}`,
              ),
              ...snapshots.map(
                ({ provider, clientReceived, stopReason }) =>
                  `Provider ${provider}: ${clientReceived} received${stopReason ? ` · ${stopReason}` : ""}`,
              ),
            ].join(" · ");
            record({
              source: "Guest client · node2",
              title: titles[step],
              detail,
            });
          }
          if (step === "streaming" && !cut) {
            await lab.link(false);
            cut = true;
            record({
              source: "unLAB control switch",
              title: "Provider 2 authority link cut",
              detail:
                "node3 / eth1 only. Both data ports remain connected to switch0.",
            });
            const marker = await client("touch /tmp/clank-revoke");
            if (marker.exitCode !== 0)
              throw new Error(
                "Could not signal the guest to revoke the grant.",
              );
          }
          if (step === "both-stopped" && cut && !restored) {
            await lab.link(true);
            restored = true;
            record({
              source: "unLAB control switch",
              title: "Provider 2 authority cable reconnected",
              detail:
                "Waiting for a successful authority poll and a no-resume check.",
            });
          }
          if (step === "complete") complete = true;
        }
        processed = lines.length;
        const exit = /^CLANK_EXIT (\d+)$/m.exec(result.output);
        if (exit) {
          if (exit[1] === "0" && complete && restored) return;
          const summary = result.output
            .split("\n")
            .find((line) =>
              /^(?:Error|AssertionError|TypeError|CLANK_ERROR)\b/.test(
                line.trim(),
              ),
            )
            ?.trim();
          throw new Error(
            `Guest stream fixture failed (exit ${exit[1]}). ${summary ?? "See node2 terminal for details."}`,
          );
        }
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
      throw new Error("Timed out waiting for the guest stream fixture.");
    } finally {
      if (cut && !restored) await lab.link(true);
    }
  };
}
