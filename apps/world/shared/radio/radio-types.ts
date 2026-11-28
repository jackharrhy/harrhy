export type RoomRecord = {
  slug: string;
  name: string;
  createdAt: number;
};

export interface RadioRuntimeService {
  listRooms(): Promise<RoomRecord[]>;
  getRoom(roomSlug: string): Promise<RoomRecord | null>;
  createRoom(
    room: Pick<RoomRecord, "slug" | "name">,
  ): Promise<"created" | "exists">;
  fetchRoom(
    roomSlug: string,
    pathname: string,
    init?: Request | RequestInit,
  ): Promise<Response>;
  uploadTrack(
    request: Request,
    roomSlug: string,
    trackId: string,
  ): Promise<Response>;
  serveTrack(
    request: Request,
    roomSlug: string,
    trackId: string,
  ): Promise<Response>;
}
