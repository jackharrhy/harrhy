export function getRoomsUrl(): string {
  return "/radio/rooms";
}

export function getRoomSnapshotUrl(roomSlug: string): string {
  return `/radio/rooms/${encodeURIComponent(roomSlug)}`;
}

export function getWsUrl(roomSlug: string, listenerName: string): string {
  const { protocol, host } = window.location;
  const wsProto = protocol === "https:" ? "wss" : "ws";
  return `${wsProto}://${host}/radio/ws/${encodeURIComponent(roomSlug)}?name=${encodeURIComponent(listenerName)}`;
}

export function getTrackCreateUrl(roomSlug: string): string {
  return `/radio/rooms/${encodeURIComponent(roomSlug)}/tracks`;
}

export function getTrackContentUrl(roomSlug: string, trackId: string): string {
  return `/radio/rooms/${encodeURIComponent(roomSlug)}/tracks/${encodeURIComponent(trackId)}/content`;
}
