// Trusted install step. Publish the artifact before switching the full-cart pin.
import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { compile, publish, sha } from "../../../core/wasm/aot.mjs";

const raw = readFileSync(process.argv[2]);
const dir = resolve(process.argv[3] ?? "target/desktop", "native");
mkdirSync(dir, { recursive: true, mode: 0o700 });
const { image, hit } = compile(raw);
const hash = sha(image);
publish(join(dir, hash + ".aot"), image);
publish(join(dir, sha(raw) + ".pin"), Buffer.from(hash));
console.log(hit ? "AOT cache hit" : "AOT compiled", process.argv[2]);
