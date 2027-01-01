{
  description = "ComputerJack portable World build tools for x86_64 Linux";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { nixpkgs, ... }:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs { inherit system; };
      llvm = pkgs.llvmPackages_21;
      odin = pkgs.runCommandCC "odin-2026-12a" {
        src = pkgs.fetchurl {
          url = "https://github.com/odin-lang/Odin/releases/download/dev-2026-12a/odin-linux-amd64-dev-2026-12a-christmas.tar.gz";
          sha256 = "891edd28dd430925b1d22de0d73e731eb9a74d049bf16ee50244e970b94c00c3";
        };
      } ''
        mkdir -p $out/bin
        tar xzf $src --strip-components=1 -C $out
        # The Linux release ships source bindings without their native archives.
        for unit in stb_image stb_image_write stb_image_resize2 miniaudio; do
          vendor=stb
          if [ "$unit" = miniaudio ]; then vendor=miniaudio; fi
          cc -c -fPIC "$out/vendor/$vendor/src/$unit.c" -o "$unit.o"
          ar rcs "$out/vendor/$vendor/lib/$unit.a" "$unit.o"
        done
        ln -s ../odin $out/bin/odin
      '';
      pnpm = pkgs.stdenv.mkDerivation {
        name = "pnpm-12.21.0";
        src = pkgs.fetchurl {
          url = "https://registry.npmjs.org/@pnpm/exe.linux-x64/-/exe.linux-x64-12.21.0.tgz";
          sha256 = "5e853227a4fa387a95cf6f61400a83d1fc7e3164943c00e275f8756b75939de2";
        };
        nativeBuildInputs = [ pkgs.autoPatchelfHook ];
        buildInputs = [ pkgs.stdenv.cc.cc.lib ];
        dontStrip = true;
        installPhase = "install -Dm755 pnpm $out/bin/pnpm";
      };
      wasi = pkgs.stdenv.mkDerivation {
        name = "wasi-sdk-35.0";
        src = pkgs.fetchurl {
          url = "https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-35/wasi-sdk-35.0-x86_64-linux.tar.gz";
          sha256 = "92848e3c1e3ba924d88489232ab916af7e7ff143ae9dd5f0e437ee0ba4e88d72";
        };
        nativeBuildInputs = [ pkgs.autoPatchelfHook ];
        buildInputs = [ pkgs.stdenv.cc.cc.lib pkgs.ncurses ];
        dontStrip = true;
        installPhase = "mkdir -p $out; cp -a . $out";
      };
      geometry = builtins.fromJSON (builtins.readFile ./tools/build/geometry/sources.json);
      archives = pkgs.linkFarm "geometry-archives" (pkgs.lib.mapAttrsToList (name: pin: {
        name = "${name}.tar.gz";
        path = pkgs.fetchurl pin;
      }) geometry);
      baker = pkgs.stdenv.mkDerivation {
        name = "computerjack-baker";
        src = ./.;
        nativeBuildInputs = [ odin pkgs.nodejs_26 pkgs.cmake llvm.clang llvm.lld llvm.bintools ];
        ODIN_ROOT = odin;
        COMPUTER_GEOMETRY_ARCHIVES = archives;
        dontConfigure = true;
        buildPhase = "node build.ts tools";
        installPhase = "install -Dm755 target/tools/bake $out/bin/bake";
      };
    in {
      packages.${system}.default = baker;
      checks.${system} = {
        inherit baker;
        solid = pkgs.runCommandCC "computerjack-solid-tests" {
          nativeBuildInputs = [ odin llvm.clang llvm.lld ];
          ODIN_ROOT = odin;
        } ''
          odin test ${./.}/engine/solid -vet -strict-style -out:$PWD/solid-tests
          touch $out
        '';
      };
      devShells.${system}.default = pkgs.mkShell {
        packages = [
          odin pkgs.nodejs_26 pnpm pkgs.python313 pkgs.uv pkgs.cmake
          llvm.clang llvm.lld llvm.bintools pkgs.gitMinimal pkgs.cacert
        ];
        ODIN_ROOT = odin;
        WASI_SDK_PATH = wasi;
        CLANG = "${llvm.clang-unwrapped}/bin/clang";
        UV_PYTHON = "${pkgs.python313}/bin/python3";
        UV_PYTHON_DOWNLOADS = "never";
      };
    };
}
