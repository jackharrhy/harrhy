// Use the same compiler input and static generator as pkg.odin-lang.org.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

const odin = process.env.COMPUTER_ODIN || "odin";
const work = resolve("target/docs");
const site = join(work, "site");
mkdirSync(work, { recursive: true });
function run(command: string, args: string[], cwd = process.cwd()) {
  execFileSync(command, args, { cwd, stdio: "inherit" });
}

function checkout(repo: string, revision: string) {
  const dir = join(work, revision);
  if (!existsSync(dir)) {
    run("git", [
      "clone",
      "--depth=1",
      "--revision=" + revision,
      "https://github.com/" + repo,
      dir,
    ]);
  }
  return dir;
}

function generator() {
  const source = checkout(
    "odin-lang/pkg.odin-lang.org",
    "02865d07bbcf6d827b051350efb0cd860c285d23",
  );
  const binary = join(
    source,
    process.platform === "win32" ? "odin-doc.exe" : "odin-doc",
  );
  if (existsSync(binary)) return binary;
  const flags = [];
  // Odin vendors cmark on Windows. Keep the static library local elsewhere.
  if (process.platform !== "win32") {
    const cmark = checkout(
      "commonmark/cmark",
      "bb3678d7a73cb02d35c8876ecd097072636200a8",
    );
    const build = join(cmark, "build");
    run("cmake", [
      "-S",
      cmark,
      "-B",
      build,
      "-DCMARK_SHARED=OFF",
      "-DCMARK_TESTS=OFF",
      "-DCMAKE_INSTALL_LIBDIR=lib",
      "-DCMAKE_INSTALL_PREFIX=" + build,
    ]);
    run("cmake", ["--build", build, "--target", "install", "--parallel", "4"]);
    const linker = process.platform === "darwin" ? "-fuse-ld=/usr/bin/ld " : "";
    flags.push(
      "-extra-linker-flags:" + linker + '-L"' + join(build, "lib") + '"',
    );
  }
  run(odin, ["build", ".", "-out:" + binary, ...flags], source);
  return binary;
}

const roots = { computer: "sdk/odin", shared: "shared", engine: "engine" };
const packages = readFileSync("sdk/odin/exports.tsv", "utf8")
  .split(/\r?\n/)
  .flatMap((line) => {
    const [visibility, name, path] = line.split("\t");
    return visibility === "public" && path !== "-" ? [name] : [];
  });
const input = join(work, "sdk.odin");
writeFileSync(
  input,
  [
    "package docs",
    ...packages.map((name) => 'import _ "' + name + '"'),
    "",
  ].join("\n"),
);
const collections = Object.entries(roots).map(([name, path]) => [
  name,
  {
    name,
    base_url: "/" + name,
    root_path: resolve(path),
    source_url: "/src/" + name,
    license: {
      text: "Repository",
      url: "https://github.com/jackharrhy/harrhy",
    },
  },
]);
const config = join(work, "collections.json");
writeFileSync(
  config,
  JSON.stringify({ collections: Object.fromEntries(collections) }),
);
const output = join(work, "sdk");
run(odin, [
  "doc",
  input,
  "-file",
  "-all-packages",
  "-doc-format",
  "-out:" + output,
  ...Object.entries(roots).map(
    ([name, path]) => "-collection:" + name + "=" + path,
  ),
]);
const tool = generator();
rmSync(site, { recursive: true, force: true });
mkdirSync(site);
run(tool, [output + ".odin-doc", config], site);
for (const name of packages) {
  if (!existsSync(join(site, name.replace(":", "/"), "index.html")))
    throw Error("Missing documentation for " + name);
}

// Source links should show this checkout, including uncommitted declarations.
for (const [name, path] of Object.entries(roots)) {
  const dir = join(site, name);
  for (const file of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith("signatures.json")) continue;
    const pkg = dirname(file);
    const dest = join(site, "src", name, pkg);
    mkdirSync(dest, { recursive: true });
    for (const src of readdirSync(join(path, pkg))) {
      if (src.endsWith(".odin") || src.endsWith(".LICENSE"))
        copyFileSync(join(path, pkg, src), join(dest, src));
    }
  }
}
// The generator links re-exports under the exporting package using the
// defining file's name and line. Mirror just those source files there.
for (const [from, to] of [
  ["computer/posix/input.odin", "engine/scene/input.odin"],
  ["shared/documents/document.odin", "engine/documents/document.odin"],
  ["shared/documents/prediction.odin", "engine/documents/prediction.odin"],
]) {
  const dest = join(site, "src", to);
  if (!existsSync(dest)) copyFileSync(join(site, "src", from), dest);
}
console.log(packages.length, "public SDK packages plus dependencies in", site);
