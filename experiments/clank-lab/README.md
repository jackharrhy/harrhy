# Clank Lab

A browser-only experiment for synthetic lease and revocation behavior. Three Alpine guests run under [unLAB](https://github.com/gregbell/unlab). Node 1 hosts the authority and one provider, node 2 is the client, and node 3 hosts the other provider. They use guest-local SQLite and Cap’n Web over WebSockets on a virtual Ethernet switch.

```sh
cd experiments/clank-lab
./build.sh .build-stream
(cd .build-stream && npm run preview -- --port 18265)
```

Open <http://127.0.0.1:18265> in Chromium, select **Start lab**, then **Run stream scenario**. The runner cuts only provider 2’s authority cable, waits for proof that frames still arrive on the separate client network, then revokes the shared lease. The healthy provider stops after observing revocation; the isolated provider stops at its local lease deadline. Reconnecting its authority cable must restore polling without restarting either stream. The rack opens each guest terminal; the scenario shows provider enqueue times, received counts, and the reconnect result. Reload to run again.

`browser/` owns the Remix workbench and composes the upstream runtime and built-in command service. `guest/` owns the fixture and offline guest provisioning. The trace renders guest evidence and switch actions; it does not attest to production authorization. The runtime does not start WebMCP, CLI links, or SSH sharing. The guests boot without a package gateway. Build downloads happen on the host; the browser needs only same-origin assets at runtime.

Build with Node 26/npm 11, `curl`, `tar`, `sha256sum`, and `mkfs.erofs` with Zstandard support (erofs-utils 1.8+). The script pins the MIT-licensed unLAB archive and installs from npm lockfiles. The static site and unLAB license are in `.build-stream/dist/`. Pass a fresh `.build-NAME` to build beside an existing artifact; the named output must not exist. Use a dedicated loopback origin: on startup the lab clears old guest disks from that origin. Run only one active lab tab per origin.

With the loopback preview running, smoke test using a locally installed Chrome:

```sh
HARRHY_CLANK_LAB_BUILD=.build-stream HARRHY_CLANK_LAB_ORIGIN=http://127.0.0.1:18265 \
  HARRHY_CLANK_LAB_CHROME=/usr/bin/google-chrome node __tests__/smoke.mjs
```

Omit the override to use Playwright’s Chromium (`cd .build-stream && npx playwright install chromium`). Set `HARRHY_CLANK_LAB_SCREENSHOTS=1` to write desktop/mobile screenshots to `/tmp`.
