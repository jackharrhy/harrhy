import { createServer } from "node:http";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { serve } from "../../../hosts/web/scripts/serve.ts";
const root = resolve(process.argv[2] ?? "", "play");
if (!process.argv[2] || !existsSync(resolve(root, "boot.json")))
  throw Error("Give the imported project directory");
const http = createServer(serve(root));
http.listen(0, "127.0.0.1", () =>
  console.log("http://127.0.0.1:" + http.address().port + "/#canvas=song"),
);
