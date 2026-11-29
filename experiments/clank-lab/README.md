# Clank Lab

A browser-only experiment for synthetic lease and revocation behavior. Three Alpine guests run under [unLAB](https://github.com/gregbell/unlab). Node 1 hosts the authority and one provider, node 2 is the client, and node 3 hosts the other provider. They use guest-local SQLite and Cap’n Web over WebSockets on a virtual Ethernet switch.

```sh
cd experiments/clank-lab
./build.sh
(cd .build && npm run preview)
```

Open <http://127.0.0.1:18263> in Chromium and select **Start lab**. Select a rack row to see its guest terminal. **Revoke grant** commits at the authority and probes the providers before they apply the revocation. **Apply revocation** reports each provider’s response. **Cut client link** checks ICMP with the link disconnected; **Reconnect** probes access using the same grant. **Wait for lease expiry** issues and tests a separate short lease. Reload to start fresh.

`browser/` owns the Remix workbench and composes the upstream runtime and built-in command service. `guest/` owns the fixture and offline guest provisioning. The trace renders guest evidence and switch actions; it does not attest to production authorization. The runtime does not start WebMCP, CLI links, or SSH sharing. The guests boot without a package gateway. Build downloads happen on the host; the browser needs only same-origin assets at runtime.

Build with Node 26/npm 11, `curl`, `tar`, `sha256sum`, and `mkfs.erofs` with Zstandard support (erofs-utils 1.8+). The script pins the MIT-licensed unLAB archive and installs from npm lockfiles. The generated static site and unLAB license are in `.build/dist/`; `.build` is disposable. Use a dedicated loopback origin: on startup the lab clears old guest disks from that origin. Run only one active lab tab per origin.

With the loopback preview running, smoke test using a locally installed Chrome:

```sh
HARRHY_CLANK_LAB_CHROME=/usr/bin/google-chrome node __tests__/smoke.mjs
```

Omit the override to use Playwright’s Chromium (`cd .build && npx playwright install chromium`). Set `HARRHY_CLANK_LAB_SCREENSHOTS=1` to write desktop/mobile screenshots to `/tmp`.
