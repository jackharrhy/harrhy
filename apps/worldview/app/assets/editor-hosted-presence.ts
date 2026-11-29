import type {
  CollaborationPresence,
  HostedMapLaunch,
} from "@harrhy/maps-protocol";

export function hostedShareUrl(mapId: string, origin: string): string {
  const url = new URL("/editor", origin);
  url.searchParams.set("hostedMap", mapId);
  return url.toString();
}

interface VisibleParticipant {
  readonly actorId: string;
  readonly displayName: string;
  readonly color: string | null;
  readonly viewport: string;
  readonly selectedCount: number;
  readonly editing: boolean;
}

function viewportLabel(viewport: CollaborationPresence["viewport"]): string {
  switch (viewport) {
    case "xy":
      return "Top";
    case "xz":
      return "Front";
    case "yz":
      return "Side";
    case "perspective":
      return "3D";
    default:
      return "Idle";
  }
}

export interface HostedPresenceState {
  readonly mapId: string;
  readonly displayName: string;
  readonly connection: "viewing" | "connecting" | "connected" | "disconnected";
  readonly participants: readonly VisibleParticipant[];
}

export function buildHostedPresenceState(
  map: HostedMapLaunch | null,
  participants: readonly CollaborationPresence[],
  connection: HostedPresenceState["connection"] | null,
): HostedPresenceState | null {
  if (!map) return null;
  return {
    mapId: map.id,
    displayName: map.displayName,
    connection: connection ?? "viewing",
    participants: (connection === "connected" ? participants : []).map(
      (participant) => ({
        actorId: participant.actorId,
        displayName: participant.displayName ?? participant.actorId,
        color: participant.color ?? null,
        viewport: viewportLabel(participant.viewport),
        selectedCount: participant.selectedObjectIds?.length ?? 0,
        editing: !!participant.preview,
      }),
    ),
  };
}
