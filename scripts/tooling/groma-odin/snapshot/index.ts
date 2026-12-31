// The temporary package map and its source outlines use the same files and
// compiler evidence as the report. No game binaries are copied to the map.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import scanner from "../index.ts";

export default {
  ...scanner,
  async scan(root: string) {
    return JSON.parse(readFileSync(join(root, "observation.json"), "utf8"));
  },
};
