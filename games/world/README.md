# World

World is a sandbox project for [ComputerJack](../../computer/README.md). Workshop
and Loft are two shared rooms. Their maps, finishes, visitor model and portal
destinations live here. World currently has no sound bank. Voice comes from
the multiplayer session.

To preview a custom Half-Life-era map in a separate project, see the
[GoldSrc BSP30 importer](tools/goldsrc/README.md).

## Workshop

Turn around at spawn to see the 2 m print of the [Unified Geologic Map
of the Moon](https://www.usgs.gov/media/images/fortezzo-et-al-2020-unified-map-moon)
by Fortezzo, Spudis and Harrel (USGS, 2020, public domain). The
[200 dpi reproduction](https://commons.wikimedia.org/wiki/File:Unified_Geologic_Map_of_The_Moon_200dpi.jpg)
was filtered in linear light to 2048². The quad restores the aspect ratio.

Follow the 19 m passage into the rotunda. The framed opening on the left
leads to Loft. In a joined room on native or WebGPU, approach the large screen, look at its
lower half and press E to use Stitch. Escape steps away. Local map previews
show the layout. Use a joined editor session for shared changes.

A fresh [Workshop](../../computer/spec/workshop.fdoc) starts empty. Drop
a supported [score](../../computer/carts/pattern/README.md) on the root
to create a song project. Choose **Run → Monitor** and connect the song
output to hear it. Dropping the same file again creates a second performance.
[The Pocket duet](../../computer/carts/pocket/README.md) remains a separate
preset at `/#canvas=pocket` on the full Stitch desktop.

The computer is the floor cabinet to the right of the screen. From left to
right its jacks are **West lens**, **Desk lens**, **East throw**, and **display**.
Hold the **left mouse button** on a plug, aim at another socket and release.
The signal cuts as soon as you pull the plug. A green socket accepts the
lead. Dropping one camera into the other input parks the displaced lead
below its original jack. Drag that loose end to the vacant input to finish
the swap. Release away from a compatible jack to leave a cable hanging.

Alternatively, aim at a plug and press **E** to disconnect it.
Press **E** at an empty jack to reconnect. To exchange cameras, unplug one,
use the occupied camera input and then use the empty input. Another player
can take a loose plug with **E**. Everyone in the room sees the new routing.
Disconnecting the white display lead takes viewers out of Stitch and blanks
the glass. The computer keeps running, including the separate projector.

The clipped runs stay fixed. From each last guide to the plug, gravity,
bending and contact with other leads and the room run on the simulation
clock. Pulling feeds slack through the guide. Moving more than 3.6 m
from the cabinet jack parks the held plug. Clients use the shared grab
and routing state and simulate the flexible spans locally. A late joiner
can see a different swing as the cables settle.

From `computer/`, with `target/tools/bake` built, run
`node tools/verify/rope/check.ts` for a four-lead crossing, floor and wall
test. It times the solver in a two-triangle scene, excluding rendering.
Use `node tools/verify/network/workstation.mjs <player> --hardware` for
the two-player Workshop patch test.

**West lens** takes in the room, including your own avatar. **Desk lens**
gives a closer view of the desk. **East throw** on the right drives
the projection on the curved wall. Drag a cyan
output onto the projector’s single image input. The duet starts with West lens
connected directly. The following CRT and Composite controls apply to the
separate Room projection preset. Try CRT, then step away
and look right. For the camera alone, wire Desk lens or DataMosh directly.
To restore the two-feed blend, wire **Composite** back to East throw. Its
upper input takes the background and its lower input takes the layer.
Drag horizontally in Composite to preview the opacity locally. Click to
bypass the layer. Room images stay on each viewer’s GPU.
The shared document records the cables. The `terminal` on each adapter in
[the project](../../computer/carts/stitch/projection.kv3) selects a physical
socket by its name in [the room](program/entry.odin). Additional sockets
of the same type reuse the first bound adapter and start unwired in
the graph. Patching a different physical camera into an input leaves
the graph's cables in place. Opening
another copy of the camera cart from Run grants it no device.
A room camera never opens a webcam.

Try **Run → Display bench**, then **Fit**. Drag its cyan output to
**East throw** to put just the scope on the wall. Or feed it into
**Composite** alongside the camera. A display renders once per client and its
image can feed several inputs.

**OUT / Monitor** carries audio at the bottom of the screen. Connect an
orange audio output to hear it from the monitor. The spatial mix follows
each listener’s position. An unconnected speaker cart cannot send sound
to the room when the monitor jack is present.

Try **Tracker**, click an empty note cell, then drag the right jack on
**Stereo out** to **OUT / Monitor**. This replaces the previous speaker
cable. Press **Play** on the pattern grid. Stitch inserts **Tracker out**
to run the instrument on the audio clock. Its orange jack can feed any
compatible effect. **Fit** leaves the edges clear for the room devices.

The passage and drum meet at the mouth of the chamber. Keep the passage
width and crown consistent with the opening in `rotunda.fdef`. The ceiling
and drum use the same angular divisions. The green dado, narrow stripe
and bare concrete above it share a radius. The painted deck continues
through the opening. Each pair of wall tubes and its light move together.

The print sets the shared logical height with `actuator.layout_height` and
the width follows its physical aspect. Each camera sets its own raster density.
Resizing a viewer leaves the shared cable and pane positions alone.

The workshop uses [CC0 models from The Base Mesh](tools/workshop-models.md).
Place the original ZIPs in a directory and run
`python3 tools/import_workshop.py DIRECTORY` from here to regenerate the
FBMD meshes. The importer checks the OBJ hashes before assigning finishes
by connected component. It projects local positions in metres so the
worktop grain follows the desk and cloth follows the chair when rotated.

Each strip has a downward area light and a short-range tube that lights
the housing. The wall bezel frames the shared live Stitch desktop. The
small CRT on the repair desk is an unpowered prop.

## Visitor motion

World plays the CC0 [Quaternius Universal Animation Library](https://quaternius.com/packs/universalanimationlibrary.html)
as retargeted by [KinemIQ](https://github.com/Kinemiq/free-game-animations/releases/tag/v1.0).
The seven tracks are relaxed idle, walk, jog, crouched idle, crouched walk,
airborne and landing. The importer samples the GLB hierarchy at 30 Hz,
removes horizontal travel and keeps 13 joint positions in millimetres.
In the jog the right foot crosses the floor during swing. The importer
mirrors the left leg half a cycle later to remove that extra contact.

The stair ascent and descent come from [CMU capture 114_09](https://mocap.cs.cmu.edu/search.php?subjectnumber=114),
using Bruce Hahne's BVH conversion. The data used in this project was
obtained from mocap.cs.cmu.edu. The database was created with funding
from NSF EIA-0196217. See the [conversion notes and terms](https://github.com/una-dinosauria/cmu-mocap/blob/09a07f54f3bbb58797325f009282d0b2048a2871/READMEFIRST.txt).

The offline importer uses [bvh-python](https://github.com/20tab/bvh-python)
and SciPy to sample the skeleton. Two successive footfalls become the two
halves of a cycle, with left contact at phase zero. This follows the
[Esoterica sync track](https://github.com/BobbyAnguelov/Esoterica/blob/c99a946/Code/Engine/Animation/AnimationSyncTrack.h)
convention. Flat treads at different heights select the stair blend.
Continuous slopes keep the normal locomotion clips. At speed the actor
can span several steps. A planted toe holds a world position through
stance, then releases into swing. Turning beyond reach releases it early.

World defines nine clip leaves and eight linear blends in
[`motion/pose.odin`](program/motion/pose.odin). The [shared animation
package](../../computer/shared/animation) propagates weights backwards
from the requested output. Multiple edges into a clip contribute to one
sample. This is valid for the imported positions and other linear tracks.
Rotation blending, discrete events and IK need their own operations.

The terrain correction follows the world height beneath each swinging
foot. Its critically damped spring comes from Daniel Holden's
[Motion Matching sample](https://github.com/orangeduck/Motion-Matching/blob/57b7250/spring.h)
with the [exponential approximation](https://github.com/orangeduck/Motion-Matching/blob/57b7250/common.h).
The spring tracks the support surface so the clip still supplies the lift.
It yields to the ankle and toe clearance constraints and resets at contact.

The controller moves the player. Distance travelled advances the stride.
After sampling, each grounded ankle and toe probes the current collision
scene. The foot rotates with the support normal as the sole comes down.
Both legs share a pelvis adjustment and use the clip's bend planes and
bone lengths for two-bone IK. Airborne poses stay authored. The solved
pose is shared across views and never changes the movement capsule.
The arm carrying a cable also uses two-bone IK to reach the in-world plug.

The generated tracks ship with the game. To reproduce them, download
`KinemIQ_Free_Animations_CC0_GLB.zip` from the v1.0 release and
[114_09.bvh](https://raw.githubusercontent.com/una-dinosauria/cmu-mocap/09a07f54f3bbb58797325f009282d0b2048a2871/data/114/114_09.bvh),
then run these commands from `games/world`.

```sh
uv run tools/import_motion.py /path/to/KinemIQ_Free_Animations_CC0_GLB.zip
uv run tools/import_stairs.py /path/to/114_09.bvh
odin test program/motion -collection:shared="$PWD/../../computer/shared" -vet -strict-style
```

## Two local editors

Build the native player as described in the ComputerJack README. From the
computer directory, use a scratch copy if edits should stay outside Git.

```fish
set scratch (mktemp -d)
cp -R ../games/world "$scratch/project"
env COMPUTER_ROOM_ID= COMPUTER_PROJECT_DIR="$scratch/project" COMPUTER_ENGINE_DIR="$PWD/engine" COMPUTER_DATA_DIR="$scratch/state" target/world/native/player serve --map workshop --players 2
```

Leave that terminal running. In two more terminals in the same directory,
run `target/world/native/player play --join "PATH"` with a different printed
invitation path in each. Keep the invitations private. The room listens on
loopback. Move with WASD and aim at a wall or the floor. Hold Q and scroll
to choose a finish. Release Q to apply. The server owns the document.
Check the scratch project's data/maps/workshop folder for saved changes.

## Room access

Visitors can enter Workshop and Loft, talk and travel between them. Open
the people menu and choose **Sign in or manage room** to return to World.
This leaves the game. Sign in through Harrhy and pick a room.

- **Owner** — ask someone to request access or paste their account ID into
  **Invite to edit**. The invite stays on their World page until they
  accept or decline it, or you cancel it.
- **Visitor** — choose **Request to edit**. Refresh the room page once the
  owner has invited you. Choose **Accept invitation**, then **Edit workshop**
  or **Edit loft**. Requests and invitations alone do not grant editing.
- **Editor** — use Shift+E and the arrow keys to move a brush. Save with
  Ctrl+S or Command+S. Undo with Ctrl+Z or Command+Z.
- **Owner** — choose **Revoke access** on the room page to stop an editor.
  They can continue visiting. Their earlier edits remain in the document.

Invitations are in-app. Share the room page with the other person directly.
Access follows the signed-in account across browsers. It applies to one
room only. A portal asks the destination for fresh rights.

### Local operator setup

Keep the existing Harrhy development login and persistent Auth Store binding.
The only World hosts are `world.harrhy.localhost` and `world.localhost`.
Use HTTPS with the matching auth subdomain. The smoke test in the
[ComputerJack README](../../computer/README.md#verify-multiplayer-locally)
sets up isolated test accounts, browser profiles and scratch rooms.

For a persistent development room, run the same native server as above
with a stable project directory and a separate data directory per room.
Set the following in the server and Hub development environments.

| Odin authority         | Hub                                              | Value                                                                                                                                      |
| ---------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| COMPUTER_ROOM_ID       | WORLD_LOCAL_PORT or WORLD_LOFT_PORT              | Run one authority per map with ID `workshop` or `loft`. Give Hub the matching printed loopback port. Workshop supplies the shared build.   |
| COMPUTER_PUBLIC_ORIGIN |                                                  | Exact HTTPS origin of the local World site including port                                                                                  |
| COMPUTER_QUIC_BIND     | WORLD_QUIC_HOST                                  | Leave both unset for local testing. For a private network, set both to the authority machine's reachable IPv4 address.                     |
| COMPUTER_ROOM_SECRET   | WORLD_LOCAL_SECRET                               | Same private random value for both servers and Hub, at least 32 characters                                                                 |
| COMPUTER_GUEST_SEATS   |                                                  | Number of connections available to the website, including signed-in editors. Set equal to `--players` for an entirely web-accessible room. |
|                        | WORLD_WORKSHOP_OWNER_DID or WORLD_LOFT_OWNER_DID | The intended owner's account ID, shown after sign-in on World                                                                              |

The operator configures the initial owner of each room. Signing in first
does not claim a room. Missing or changed owner configuration disables
hosted editing. Changing the variable does not transfer ownership.
The persistent Auth Store holds room relationships and their audit history.
The native authority owns the map. A single-use grant establishes an edit
lease. The browser renews it through Hub every 10 seconds. Revocation
invalidates outstanding and active editor grants. If the authority cannot
be reached, leases expire after 30 seconds without renewal. Rejoin to
restore editing after a failed renewal. Keep the service secret and
separate native invitation files private.

### One room across machines

Run one authority with `--players 3` and `COMPUTER_GUEST_SEATS=3` for
three Hub admissions. Only the game's QUIC listener binds to the chosen
interface. Hub fetches assets and issues grants through the authority's
loopback HTTP port. Run Hub beside it or forward that port to the same
loopback port on the Hub machine. Each client must be able to reach the
authority directly over UDP on that port.

Browser players join from World as usual. A native visitor using the
same build can consume a fresh guest response from Hub's `/join/grant`.
Write the following line with the returned values to a private invitation
file next to the authority's public `room.crt`, then use `player play --join FILE`.

```text
https://HOST:PORT/room#join=PLAYER.TICKET.CERTIFICATE
```

Each ticket is single-use. Never copy a private key, server secret or
account cookie to a visitor. Use a signed-in browser for editing and
lease renewal. The server's printed `/session` files are separate
operator invitations and should stay with the operator.

## Local survey maps

[Atlas](../../computer/tools/atlas/README.md) creates editable project maps.
From `computer/` open a map with
`target/world/native/player play --map /path/to/project/data/maps/NAME/map.fmap`.
The project must use the player's World material library. Use `map NAME` in
the editor console to change maps within that project after saving.
