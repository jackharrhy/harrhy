# Run in a fresh scratch directory. All build products stay outside the checkout.
set -eu
src=$(cd "$(dirname "$0")" && pwd)
dolphin=$(cd "$1" && pwd)
export GX_BUILD="$PWD/build"
cmake -G 'Unix Makefiles' -S "$dolphin" -B "$GX_BUILD" \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_CXX_FLAGS_RELEASE="-O2 -DNDEBUG" \
  -DENABLE_NOGUI=ON -DENABLE_QT=OFF -DENABLE_TESTS=OFF -DENABLE_CLI_TOOL=OFF \
  -DUSE_DISCORD_PRESENCE=OFF -DUSE_RETRO_ACHIEVEMENTS=OFF -DENABLE_AUTOUPDATE=OFF \
  -DENABLE_ANALYTICS=OFF -DUSE_MGBA=OFF -DENABLE_SDL=OFF -DENABLE_LLVM=OFF \
  -DENABLE_CUBEB=OFF -DENCODE_FRAMEDUMPS=OFF -DUSE_UPNP=OFF -DENABLE_VULKAN=OFF \
  -DCMAKE_POLICY_VERSION_MINIMUM=3.5
cmake --build "$GX_BUILD" -j4 --target dolphin-nogui
mkdir -p Contents/Resources
ln -s "$dolphin/Data/Sys" Contents/Resources/Sys
python3 -B "$src/adapt.py" "$dolphin" receiver
python3 -B "$src/relink.py" receive FifoPlayer.mm MTLMain.mm MTLGfx.mm
