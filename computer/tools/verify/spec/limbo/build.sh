#!/bin/sh
set -eu
cd "$(dirname "$0")"
root=${INFERNODE_ROOT:-"$PWD/../toolchain/infernode"}
arch=$(uname -m)
if [ "$arch" = x86_64 ]; then arch=amd64; fi
mkdir -p runtime/dis
"$root/MacOSX/$arch/bin/limbo" -w -I"$root/module" -o runtime/dis/documents.dis documents.b
"$root/MacOSX/$arch/bin/limbo" -w -I"$root/module" -o runtime/dis/client.dis client.b
