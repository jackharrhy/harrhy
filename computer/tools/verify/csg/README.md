# Workshop cut replay

Run from `computer/` on macOS with the system linker and a built baker.

```sh
odin test engine/mesh -vet -strict-style -extra-linker-flags:-fuse-ld=/usr/bin/ld
node tools/verify/csg/replay.ts > target/csg.csv
```

The replay bakes a private Workshop with cutter 203. It loads the packaged
room through the native decoder, verifies collision depths, moves the
cutter, navigates history and checks a failed solve keeps the committed
mesh, contacts and lighting. It uses the linked host's arena without opening
a window, contacting a server or touching a saved document.

Each CSV row measures a move or history operation through CPU publication.
The diagnostic phase columns time a separate repeat of the same work.
They do not add up to the publication time. Byte columns cover shifted
cut input and generated mesh and contact packets. The digest covers mesh
packets, contact faces and lighting. GPU upload and presentation are outside
this probe.
