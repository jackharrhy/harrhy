# World

World is a sandbox project for [Computer](../../computer/README.md). Workshop
and Loft are two shared rooms. Their maps, finishes, visitor model and portal
destinations live here. World currently has no sound bank. Voice comes from
the multiplayer session.

## Two local editors

Build the native player as described in the Computer README. From the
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

## Hosted visitor test

Run the Hub smoke test in the Computer README to try two browser visitors
and the portal in both directions. It starts a separate authority per room.
The browser uses a short-lived room grant. Visitors can explore and talk.
They have no editing rights. Public hosts remain disabled.
