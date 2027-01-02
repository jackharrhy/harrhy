set -eu
root=$PWD
mkdir "$1"
python3 src/lineup.py "${MATCH_FIXTURE:-src/match.json}" > "$1/lineups"
cp src/exhibition.tsv "$1/"
cd "$1"
sh "$root/src/launch.sh" "$root/build/Binaries/dolphin-emu-nogui" Vulkan "$root/disc.iso" 2>run.log
