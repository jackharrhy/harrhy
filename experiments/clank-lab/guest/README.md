# Clank Lab guest fixture

This is a synthetic SQLite/Cap’n Web demonstration on an isolated `10.88.0.0/24` unLAB switch. The lease and receipt are trusted fixture data, not signed credentials. No real account, access target, or external service is involved.

## Stage the offline guest image

In a disposable stage of the pinned unLAB source, run `npm ci` and `npm run distros -- alpine`, then run `guest/stage.sh /absolute/path/to/stage` from the Clank Lab experiment before building the browser. Requires Node, npm, and `mkfs.erofs` from erofs-utils ≥ 1.8 with zstd. The script verifies the Alpine base and every pinned aarch64 APK by SHA-256; apk then verifies their signatures while installing with `--no-network`. It replaces the stage’s `public/distros/alpine.erofs` and updates its size and digest in `distros.json`. Stage from the pristine base each time.

The build host obtains the locked npm dependencies and exact APKs; pass `CLANK_APK_CACHE=/absolute/path/to/apks` to use a prepared package cache instead of the mirror. The build fails closed if a pinned package is unavailable or differs. Guests boot with `--no-gateway`; Node, `node:sqlite`, `sqlite3`, and `/opt/clank/guest.mjs` are already in the image.

## Start and exercise

Run one authority and one or two providers, each with its own writable SQLite file:

```sh
node /opt/clank/guest.mjs authority 10.88.0.11 8080 /home/user/authority.sqlite
node /opt/clank/guest.mjs provider 10.88.0.12 8080 /home/user/provider.sqlite
```

In a guest shell controlled by unLAB, start each server in the background with stdin closed and output redirected to a log. Wait for `CLANK_READY {"role":"…","host":"…","port":8080}` in each server log before starting clients. The third guest can run the client and optionally host provider 2 as a separate process, with a separate SQLite file. All URLs are explicit `ws:` endpoints on the lab subnet.

```sh
# Complete smoke; append ws://10.88.0.13:8080 for a second provider.
node /opt/clank/guest.mjs client ws://10.88.0.11:8080 ws://10.88.0.12:8080

# Run one action per invocation; reuse the client SQLite path and provider order.
node /opt/clank/guest.mjs client baseline /home/user/client.sqlite ws://10.88.0.11:8080 ws://10.88.0.12:8080
```

Parse lines beginning `CLANK_EVIDENCE ` as JSON. The exit code determines success. A provider index is 1-based in URL order.

- `baseline`: emits `lease-issued` and `access-before-revoke`, and remembers the lease locally.
- `revoke`: writes the authority’s SQLite state and emits `revocation-committed`; this does not touch either provider.
- `probe`: opens a fresh connection and capability, then emits `access-probed` with `{provider,allowed,revision,reason?}`. After commit but before apply it can still be allowed at revision 1.
- `apply`: delivers the committed receipt, emits `revocation-enforced` after provider SQLite is updated, then reads a capability and emits `access-after-enforcement` with `allowed:false`, `reason:"revoked"`, `revision:2`. A later `probe` independently checks the persisted provider decision after reconnect.
- `expire`: issues a separate, short lease and emits `lease-expired` after `read()` returns `allowed:false`, `reason:"expired"`, `revision:1`; it does not replace the baseline lease in the client database.
- Full smoke: also emits `access-after-commit` on the same capability and `complete` after all assertions.
