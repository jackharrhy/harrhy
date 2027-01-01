{ pkgs, platform, source, world, odin, wasi, archives }:
let
  inherit (pkgs) lib;
  llvm = pkgs.llvmPackages_21;
  target = (builtins.fromJSON (builtins.readFile ./targets.json)).${platform};
  win = platform == "win32-x64";
  mac = platform == "darwin-arm64";
  network = builtins.fromJSON (builtins.readFile ../../core/network/sources.json);
  networkArchives = pkgs.linkFarm "network-archives" (lib.mapAttrsToList (name: pin: {
    name = "${name}.tar.gz";
    path = pkgs.fetchurl pin;
  }) network);
  sdk = pkgs.requireFile {
    name = "win-dev.tgz";
    sha256 = "43e07121f57e944810047f823458311f4fd1cc789168cd94f9faa30957cdea1e";
    message = "Add your private Windows SDK with nix-store --add-fixed sha256 win-dev.tgz";
  };
  runtime = lib.makeLibraryPath [ pkgs.stdenv.cc.cc.lib pkgs.zlib ];
  edge = pkgs.fetchurl target.edge;
  dawn = pkgs.fetchurl target.dawn;
  common = {
    nativeBuildInputs = [ odin pkgs.nodejs_26 pkgs.cmake llvm.clang llvm.lld llvm.bintools pkgs.pkg-config ]
      ++ lib.optionals mac [ pkgs.darwin.cctools ]
      ++ lib.optionals win [ pkgs.wine64 pkgs.unzip pkgs.python3 ]
      ++ lib.optionals (platform == "linux-x64") [ pkgs.patchelf ];
    buildInputs = lib.optionals (!win) [ pkgs.openssl pkgs.sdl3 ];
    dontConfigure = true;
    dontFixup = true;
    allowSubstitutes = false;
    ODIN_ROOT = odin;
    COMPUTER_GEOMETRY_ARCHIVES = archives;
    COMPUTER_NETWORK_ARCHIVES = networkArchives;
    COMPUTER_TARGET = platform;
    COMPUTER_ODIN_TARGET = target.odin;
    COMPUTER_TRIPLE = target.triple;
    COMPUTER_RELEASE = "1";
    COMPUTER_OPUS = "0";
    COMPUTER_VPX = "0";
    WASI_SDK_PATH = wasi;
  };
  setup = ''
    cd computer
    export HOME=$TMPDIR/home
    mkdir -p "$HOME" target/{release,migration/{network,dawn,wasm}}
  '' + lib.optionalString win ''
    mkdir target/sdk
    tar xzf ${sdk} -C target/sdk
    export LLVM=${llvm.clang-unwrapped}/bin
    export PATH="${llvm.llvm}/bin:${llvm.lld}/bin:$PATH"
    source tools/build/windows.sh
  '';
  edgeSetup = ''
    cp ${edge} target/migration/wasm/edge.${if win then "zip" else "tar.gz"}
  '' + lib.optionalString (platform == "linux-x64") ''
    export LD_LIBRARY_PATH=${runtime}:"$PWD/target/migration/wasm/lib64"
    export NIX_DYNAMIC_LINKER=$(cat "$NIX_CC/nix-support/dynamic-linker")
  '';
  # Compile expensive immutable code once. The normal player build rechecks
  # each cache entry against its exact Wasm, target, compiler pin and flags.
  aot = pkgs.stdenv.mkDerivation (common // {
    name = "computerjack-aot-${platform}";
    src = lib.fileset.toSource {
      root = ../../..;
      fileset = lib.fileset.unions [
        ../../core/wasm/aot.mjs ../../core/wasm/artifact.mjs
        ../verify/wasm/prepare.mjs ./target.ts ./targets.json ./windows.sh
      ];
    };
    buildPhase = setup + edgeSetup + ''
      mkdir -p hosts/web target/prepare/native
      cp ${world.stage}/hosts/web/host_validator.wasm hosts/web/
      node tools/verify/wasm/prepare.mjs --player --bundle=${world} --board-stage="$PWD/target/prepare/native"
    '';
    installPhase = "mv target/.computer-aot $out";
  });
  libraries = pkgs.stdenv.mkDerivation (common // {
    name = "computerjack-libraries-${platform}";
    src = lib.fileset.toSource {
      root = ../../..;
      fileset = lib.fileset.difference ../.. (lib.fileset.unions [
        ../../hosts/native ../../flake.nix ../../flake.lock ../../README.md
        (lib.fileset.fileFilter (f: f.hasExt "ts" || f.hasExt "mjs" || f.hasExt "nix") ../..)
      ]);
    };
    buildPhase = setup + ''
      odin build tools/build -build-mode:obj -use-single-module -out:target/driver.o
      clang target/driver.o -lm ${lib.optionalString (!mac) "-ldl -lpthread -no-pie"} -o target/computer
      target/computer libraries target/tools
    '';
    installPhase = ''
      mkdir $out
      mv target/{tools,computer} $out/
    '';
  });
in
assert pkgs.stdenv.hostPlatform.system == target.system;
pkgs.stdenv.mkDerivation (common // {
  name = "computerjack-${platform}";
  src = source;
  # The pinned Dawn archive targets macOS 26 and imports Metal log state.
  buildInputs = common.buildInputs ++ lib.optionals mac [ pkgs.apple-sdk_26 (pkgs.darwinMinVersionHook "26.0") ];
  passthru = { inherit libraries aot; };
  buildPhase = setup + edgeSetup + ''
    cp -r ${aot} target/.computer-aot
    cp -r ${libraries}/* target/
    cp -r ${world.stage}/{hosts,carts} .
    cp -r ${world.stage}/cart target/release/
    cp -r ${world} target/release/play
    chmod -R u+w target/release
    release=$(node tools/verify/release.ts target/release/play)
    export COMPUTER_PLAY_SHA256=''${release%% *}
    cp ${dawn} target/migration/dawn/dawn.tar.gz
    cp ${networkArchives}/civetweb.tar.gz target/migration/network/
  '' + lib.optionalString win ''
    # clang-cl records these exact /DEFAULTLIB spellings in COFF objects.
    # LLD searches the filesystem directly, outside Clang's header overlay.
    ln -s msvcrt.lib "$SDK/lib/x64/MSVCRT.lib"
    ln -s oldnames.lib "$SDK/lib/x64/OLDNAMES.lib"
    # Odin checks the whole stb image package, including its unused writers.
    # The Linux distribution only ships the C sources for those MSVC archives.
    stb=target/migration/dawn/vendor/stb
    mkdir -p "$stb/lib"
    cp -r "$ODIN_ROOT/vendor/stb/image" "$stb/"
    cp target/tools/stb_image.lib "$stb/lib/"
    for unit in stb_image_write stb_image_resize2; do
      "$CC" -c -O2 -fms-runtime-lib=dll "$ODIN_ROOT/vendor/stb/src/$unit.c" -o "target/$unit.obj"
      llvm-ar rcs "$stb/lib/$unit.lib" "target/$unit.obj"
    done
  '' + ''
    target/computer assemble target/output "$PWD/../games/world"
  '';
  installPhase = ''
    mv target/output/native "$out"
  '' + lib.optionalString (platform == "linux-x64") ''
    # Dawn opens the loader at runtime. Only the vendor ICD comes from the host.
    patchelf --add-rpath "${lib.makeLibraryPath [ pkgs.vulkan-loader ]}" "$out/player"
    patchelf --set-rpath "${runtime}" "$out/libwasmedge.so.0"
  '' + lib.optionalString mac ''
    cp -L target/migration/wasm/lib/libwasmedge.0.dylib "$out/"
  '' + lib.optionalString win ''
    cp target/sdk/x64-windows/bin/{libssl-3-x64,libcrypto-3-x64}.dll target/sdk/*140*.dll "$out/"
    rm -f "$out/player.lib"
  '';
})
