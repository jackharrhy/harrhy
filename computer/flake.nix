{
  description = "ComputerJack portable World and target-native players";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { nixpkgs, ... }:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs {
        inherit system;
        config.allowUnfreePredicate = pkg: pkg.name == "win-dev.tgz";
      };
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
        pname = "pnpm";
        version = "12.21.0";
        passthru.nodejs-slim = pkgs.nodejs_26;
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
      fs = pkgs.lib.fileset;
      # The host uses the monorepo lock and workspace links. Only expose
      # manifests to the networked fixed-output dependency fetcher.
      manifests = fs.unions [
        ../.npmrc ../pnpm-lock.yaml ../pnpm-workspace.yaml
        (fs.fileFilter (file: file.name == "package.json") ../.)
      ];
      browserDeps = pkgs.fetchPnpmDeps {
        pname = "computerjack-browser";
        src = fs.toSource { root = ../.; fileset = manifests; };
        inherit pnpm;
        pnpmWorkspaces = [ "@harrhy/computer-host" ];
        fetcherVersion = 5;
        hash = "sha256-JCHFSWsVaRej10vs/44Ly+ivi+dfCToG9DG1jb1D0zY=";
      };
      fontWheels = pkgs.linkFarm "font-wheels" (map (pin: {
        name = baseNameOf pin.url;
        path = pkgs.fetchurl pin;
      }) [
        {
          url = "https://files.pythonhosted.org/packages/96/b2/5f331aaaa041a10e63e7bf171ab7002f2f8ee9c07f3a35f2907193d36e20/fonttools-4.69.1-cp313-cp313-manylinux2014_x86_64.manylinux_2_17_x86_64.whl";
          sha256 = "845682da756e7d04f194778a9bdde667f34ab12da9d51068fbc752043d125150";
        }
        {
          url = "https://files.pythonhosted.org/packages/65/85/4c57c3cd2eee42878677b4943086e6b36cefc50214a5447028268045ce63/brotli-1.2.1-cp313-cp313-manylinux2014_x86_64.manylinux_2_17_x86_64.whl";
          sha256 = "264fd5b200f6f6170cb551a4b9fcaabf8aa846ddaefe72db4d5f49f9d3743df9";
        }
      ]);
      sourceFor = computer: fs.toSource {
        root = ../.;
        fileset = fs.unions [ manifests computer ../games/world ../packages/ui/src/fonts ];
      };
      # Editing a target linker or a Nix recipe must not recook every cart.
      portable = fs.difference ./. (fs.unions [
        ./flake.nix ./flake.lock ./README.md ./hosts/native
        ./tools/build/native.nix ./tools/build/windows.sh
        ./tools/build/targets.json ./tools/build/target.ts
        ./tools/verify/reproduce.sh ./tools/verify/wasm ./tools/verify/dawn
        ./core/wasm/artifact.mjs ./core/network/socket/prepare.mjs
        ./core/network/quic/prepare.mjs ./core/network/sources.json
      ]);
      world = pkgs.stdenv.mkDerivation {
        name = "computerjack-world";
        outputs = [ "out" "stage" ];
        src = sourceFor portable;
        nativeBuildInputs = [
          odin pkgs.nodejs_26 pnpm pkgs.pnpmConfigHook pkgs.python313 pkgs.uv
          pkgs.cmake llvm.clang llvm.lld llvm.bintools
        ];
        inherit (browserDeps) pnpmWorkspaces;
        pnpmDeps = browserDeps;
        pnpmInstallFlags = [ "--config.enable-global-virtual-store=false" ];
        # pnpm run would otherwise try to install the rest of the monorepo
        # after pnpmConfigHook has already done a frozen, filtered install.
        pnpm_config_verify_deps_before_run = "false";
        pnpm_config_offline = "true";
        dontUseCmakeConfigure = true;
        ODIN_ROOT = odin;
        COMPUTER_GEOMETRY_ARCHIVES = archives;
        COMPUTER_OPT = "-o:minimal";
        WASI_SDK_PATH = wasi;
        CLANG = "${llvm.clang-unwrapped}/bin/clang";
        UV_PYTHON = "${pkgs.python313}/bin/python3";
        UV_PYTHON_DOWNLOADS = "never";
        UV_OFFLINE = "1";
        UV_NO_INDEX = "1";
        UV_FIND_LINKS = fontWheels;
        buildPhase = ''
          cd computer
          COMPUTER_KEEP_STAGE=1 node build.ts web target/web ../games/world
          node tools/verify/release.ts target/web/play
        '';
        installPhase = ''
          cp -R target/web/play $out
          mkdir -p "$stage/hosts/web"
          cp -R target/web/cart "$stage/cart"
          rm -rf "$stage/cart/target"
          cp -R hosts/web/{apps,stitch.wasm,host_bios.wasm,host_validator.wasm,system.fgs1,system.pack} "$stage/hosts/web/"
          for file in carts/*/dsp.wasm; do install -Dm644 "$file" "$stage/$file"; done
        '';
        # Publish exactly the bytes the release verifier inspected.
        dontFixup = true;
        allowedReferences = [ ];
        allowSubstitutes = false;
      };
      geometry = builtins.fromJSON (builtins.readFile ./tools/build/geometry/sources.json);
      archives = geometryFor pkgs;
      geometryFor = buildPkgs: buildPkgs.linkFarm "geometry-archives" (buildPkgs.lib.mapAttrsToList (name: pin: {
        name = "${name}.tar.gz";
        path = buildPkgs.fetchurl pin;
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
      darwin = import nixpkgs { system = "aarch64-darwin"; };
      playerSource = sourceFor (fs.difference ./. (fs.unions [
        ./flake.nix ./flake.lock ./README.md ./tools/build/native.nix ./tools/verify/reproduce.sh ./tools/verify/dawn/world.ts
      ]));
      macPlayer = import ./tools/build/native.nix {
        pkgs = darwin;
        platform = "darwin-arm64";
        inherit world;
        archives = geometryFor darwin;
        source = playerSource;
        odin = darwin.runCommand "odin-2026-12a" {
          src = darwin.fetchurl {
            url = "https://github.com/odin-lang/Odin/releases/download/dev-2026-12a/odin-macos-arm64-dev-2026-12a-christmas.tar.gz";
            sha256 = "01f5c5149b86472ada5637d78bd8f21d65ff33c50039516bcc6358f321c138a1";
          };
        } ''
          mkdir -p $out/bin
          tar xzf $src --strip-components=1 -C $out
          ln -s ../odin $out/bin/odin
        '';
        wasi = darwin.runCommand "wasi-sdk-35.0" {
          src = darwin.fetchurl {
            url = "https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-35/wasi-sdk-35.0-arm64-macos.tar.gz";
            sha256 = "257b6c4cf1fa06006418c59e7c53a5ccf7d7020a8f18698ddef5550c17db3109";
          };
        } ''
          mkdir -p $out
          tar xzf $src --strip-components=1 -C $out
        '';
      };
      native = platform: import ./tools/build/native.nix {
        inherit pkgs platform world odin wasi archives;
        source = playerSource;
      };
    in {
      packages.aarch64-darwin.native = macPlayer;
      packages.${system} = {
        mac = macPlayer;
        inherit world;
        native = native "linux-x64";
        windows = native "win32-x64";
        default = baker;
      };
      checks.${system} = {
        inherit baker world;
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
