# Evaluate from computer/ with the existing flake lock. No song paths are inputs.
{ target, sources }:
let
  root = ../../..;
  flake = builtins.getFlake "git+file://${toString ../../../..}?dir=computer";
  pkgs = flake.inputs.nixpkgs.legacyPackages.aarch64-darwin;
  odin = flake.packages.aarch64-darwin.native.ODIN_ROOT;
  mac = target == "mac";
  win = target == "windows";
  suffix = if win then ".dll" else if mac then ".dylib" else ".so";
  zigTarget = if win then "x86_64-windows-gnu" else "x86_64-linux-gnu.2.35";
  source = pkgs.lib.fileset.toSource {
    inherit root;
    fileset = pkgs.lib.fileset.unions (map (pkgs.lib.fileset.fileFilter (f: f.hasExt "odin" && !(pkgs.lib.hasSuffix "_test.odin" f.name)))
      [ ./odin ../../../core/xmp ../../../core/media ../../../shared/song ../../../sdk/odin/pattern ]);
  };
  tools = [ pkgs.cmake pkgs.gnumake pkgs.llvmPackages_21.bintools pkgs.llvmPackages_21.clang ] ++ pkgs.lib.optional (!mac) pkgs.zig;
  setup = ''
    export HOME=$TMPDIR ZIG_GLOBAL_CACHE_DIR=$TMPDIR/cache
    export CC=clang CXX=clang++
  '' + pkgs.lib.optionalString (!mac) ''
    echo '#!${pkgs.runtimeShell}' >cc-cross
    echo 'exec zig cc -target ${zigTarget} -g0 "$@"' >>cc-cross
    echo '#!${pkgs.runtimeShell}' >cxx-cross
    echo 'exec zig c++ -target ${zigTarget} -g0 "$@"' >>cxx-cross
    chmod +x cc-cross cxx-cross
    export CC=$PWD/cc-cross CXX=$PWD/cxx-cross
  '';
  xmp = pkgs.runCommandCC "replay-xmp-${target}" { nativeBuildInputs = tools; } (setup + ''
    cmake -S ${sources}/libxmp -B obj -DCMAKE_BUILD_TYPE=Release -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
      -DBUILD_SHARED=OFF -DBUILD_STATIC=ON -DLIBXMP_PIC=ON \
      ${pkgs.lib.optionalString (!mac) "-DCMAKE_SYSTEM_NAME=${if win then "Windows" else "Linux"} -DCMAKE_SYSTEM_PROCESSOR=x86_64 -DCMAKE_AR=$(command -v llvm-ar) -DCMAKE_RANLIB=$(command -v llvm-ranlib)"}
    cmake --build obj --target xmp_static -j "$NIX_BUILD_CORES"
    mkdir $out
    cp obj/libxmp.a $out/
  '');
  probe = pkgs.runCommandCC "replay-check" { nativeBuildInputs = tools; } ''
    mkdir $out
    export ODIN_ROOT=${odin}
    "$ODIN_ROOT/odin" build ${source}/core/media/probe -o:speed -build-mode:obj -use-single-module -out:probe.o
    clang probe.o "$ODIN_ROOT/vendor/miniaudio/lib/darwin/miniaudio.a" -o "$out/probe" \
      -framework CoreAudio -framework AudioToolbox -framework Foundation
  '';
  build = pkgs.runCommandCC "replay-libs-${target}" { nativeBuildInputs = tools; } (setup + ''
    cp -R ${sources} src
    chmod -R u+w src
    cp ${./bench.cpp} src/bench.cpp
    cp ${./CMakeLists.txt} src/CMakeLists.txt
    cmake -S src -B obj -DCMAKE_BUILD_TYPE=Release -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
      ${pkgs.lib.optionalString (!mac) "-DCMAKE_SYSTEM_NAME=${if win then "Windows" else "Linux"} -DCMAKE_SYSTEM_PROCESSOR=x86_64 -DCMAKE_AR=$(command -v llvm-ar) -DCMAKE_RANLIB=$(command -v llvm-ranlib)"}
    cmake --build obj -j "$NIX_BUILD_CORES"
    mkdir -p $out
    cp obj/compare${pkgs.lib.optionalString win ".exe"} $out/
  '');
  graph = pkgs.runCommandCC "replay-graph-${target}" { nativeBuildInputs = tools; } (setup + ''
    mkdir $out
    export ODIN_ROOT=${odin}
    lib="$ODIN_ROOT/vendor/miniaudio/lib/darwin/miniaudio.a"
    ${pkgs.lib.optionalString (!mac) ''
      cp -R "$ODIN_ROOT" "$TMPDIR/compiler"
      export ODIN_ROOT="$TMPDIR/compiler"
      chmod -R u+w "$ODIN_ROOT/vendor/miniaudio/lib"
      lib="$ODIN_ROOT/vendor/miniaudio/lib/miniaudio.${if win then "lib" else "a"}"
      "$CC" -O3 -fPIC -c "$ODIN_ROOT/vendor/miniaudio/src/miniaudio.c" -o audio.o
      zig ar rcs "$lib" audio.o
    ''}
    "$ODIN_ROOT/odin" build ${source}/tools/verify/replay/odin -o:speed -no-entry-point \
      -build-mode:obj -reloc-mode:pic -use-single-module -out:graph.o \
      -target:${if mac then "darwin_arm64" else if win then "windows_amd64" else "linux_amd64"}
    # Odin targets the MS ABI. MinGW omits the MSVC floating-point marker.
    ${pkgs.lib.optionalString win ''
      echo 'int _fltused = 0x9875;' > flt.c
      "$CC" -c flt.c -o flt.o
      zig ar rcs "$lib" flt.o
    ''}
    "$CC" -shared graph.o "${xmp}/libxmp.a" "$lib" -o "$out/graph${suffix}" \
      ${if win then "-lwinmm -lole32 -luser32 -ladvapi32 -luuid -lshell32 -lntdll -lbcrypt" else if mac then "-framework CoreAudio -framework AudioToolbox -framework Foundation" else "-ldl -lpthread -lm"}
  '');
in assert builtins.elem target [ "mac" "linux" "windows" ]; { inherit graph build probe xmp; }
