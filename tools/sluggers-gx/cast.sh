set -euo pipefail
test -n "$1"
case "$1" in (*[!A-Za-z0-9_-]*) exit 2;; esac
env INNINGS="${INNINGS:-1}" sh server.sh "$1" | python3 -B src/throttle.py
