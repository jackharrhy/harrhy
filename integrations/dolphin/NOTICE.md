# Distribution boundary

This directory is an optional, separately built Dolphin integration. It is
outside the ComputerJack library, cartridge catalog, release and web bundle.
The frontends, GX codec and Dolphin source overlays use Dolphin internals.
Treat those components as part of the GPL-covered build. Preserve upstream
copyright and per-file SPDX notices in the patched files. See
[upstream-COPYING](upstream-COPYING) and [the GPL](LICENSES/GPL-2.0-or-later.txt).
The upstream revision is pinned in README.md. Keep all third-party notices
from that tree and the dependencies selected by the build. The Starworks
material includes its own [MIT notice](starworks/LICENSE).

Local research only. No permission to distribute game data is implied.
Do not publish private recordings, command payloads, profiles or disc data.
Before shipping any covered binary, audit the exact linked dependencies and
provide the matching complete corresponding source including build scripts
and changes under the applicable licenses. This directory alone is not a
source distribution of Dolphin.

The host consumes a documented byte stream. It never links Dolphin, includes
its headers, imports its objects or loads a provider supplied by another peer.
The standalone benchmark invokes a separate ComputerJack comparison process.
