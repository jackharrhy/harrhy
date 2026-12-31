#!/bin/sh
# Online smoke test. Run from computer/ after building verify-compositor.
set -eu
if [ "${1-}" = play ]; then
    test "$2" = --map
    case "$3" in "$ATLAS_PROJECT"/data/maps/atlas-*/map.fmap) ;; *) exit 1 ;; esac
    cd "$ATLAS_PROJECT"
    test -f .test-project
    mkdir opened || exit 1
    file=$3
    test -s "$(dirname "$file")/atlas.glb"
    id=$(awk '/kind = "convex"/ && /name = "Wall-0-/ && !/mat = "jade"/ {print $4; exit}' "$file")
    case "$id" in ''|*[!0-9]*) exit 1 ;; esac
    render() {
        "$WORLD_PLAYER" play --map "$file" --headless --quit-after 60 \
            --resolution 1280x800 --capture-bgra "$ATLAS_PROJECT/$1.bgra" --exec "$2"
    }
    # The editor focus camera can land behind the neighbouring building.
    # Frame the Water Street facade from outside in both clean launches.
    pose="noclip;setpos -3 2.1 2 -60 4"
    render before "$pose"
    render edit "edit;set $id mat jade;save"
    grep -q "id = $id .* mat = \"jade\"" "$file"
    render reopened "$pose"
    test -s before.bgra && test -s reopened.bgra
    if cmp -s before.bgra reopened.bgra; then exit 1; fi
    echo "Saved and reopened wall $id in $file" > passed
    exit 0
fi

export WORLD_PLAYER=${WORLD_PLAYER:-"$PWD/target/world/native/player"}
export ATLAS_PLAYER="$PWD/tools/atlas/check-create.sh"
export COMPUTER_STITCH_PROFILE=''
tmp=$(mktemp -d "$PWD/target/atlas-create-XXXXXXXX")
echo "$tmp"
export COMPUTER_DATA_DIR="$tmp"
export ATLAS_PROJECT="$tmp/project"
cp -R ../games/world "$ATLAS_PROJECT"
touch "$ATLAS_PROJECT/.test-project"
target/desktop/verify-compositor hosts/native/boot.kv3 "$tmp/run" --atlas-create
for i in $(seq 1 120); do
    if test -s "$ATLAS_PROJECT/passed"; then
        cat "$ATLAS_PROJECT/passed"
        exit 0
    fi
    sleep 1
done
exit 1
