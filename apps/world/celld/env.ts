import type { RadioRoomCell } from "./radio-room-cell.ts";
import type { RoomDirectoryCell } from "./room-directory-cell.ts";
import type { WorldAssetCell } from "./world-asset-cell.ts";
import type { WorldRoomCell } from "./worker.ts";

export interface Env {
  ASSETS: Fetcher;
  WORLD_ROOM: DurableObjectNamespace<WorldRoomCell>;
  WORLD_ASSETS?: DurableObjectNamespace<WorldAssetCell>;
  RADIO_ROOMS: DurableObjectNamespace<RadioRoomCell>;
  ROOM_DIRECTORY: DurableObjectNamespace<RoomDirectoryCell>;
  TRACKS: R2Bucket;
  HARRHY_WORLD_ORIGIN?: string;
  HARRHY_WORLD_4ORM_ORIGIN?: string;
  HARRHY_WORLD_REF_ORIGIN?: string;
  HARRHY_WORLD_REF_BOARD_ID?: string;
  HARRHY_WORLD_REF_TOKEN?: string;
  HARRHY_WORLD_SLIDES_ORIGIN?: string;
  HARRHY_WORLD_DEV_SURFACES?: string;
}
