# `@harrhy/board-app`

Tiny always-on-top status board for agents and personal todos, backed by a single TSV file (`~/.config/board/state.tsv`, override with `BOARD_DIR`).

## Entry points

- `src/main.rs` — zero-dependency Rust CLI (`board set|ask|done|clear|todo|check|show|open|quit`).
- `app/Sources/Board/main.swift` — macOS 14+ SwiftUI floating window (`Board.app`, no Dock icon) that watches `state.tsv` and redraws.
- `app/install.sh` — builds and installs `~/Applications/Board.app`.
- `skill/SKILL.md` — agent skill instructions for reporting status.

## Usage

```sh
board set   <agent> <what it is doing>
board ask   <agent> <question>
board done  <agent> [note]
board clear <agent>
board todo  <agent> <text>
board check <agent> <n>
board show
board open | quit
```

## Build, check, and install

```sh
pnpm run board:check
pnpm run board:install
```

`board:check` runs `cargo check --locked --all-targets`, `cargo test --locked`, and (on macOS) `swift build` in `app/`.
