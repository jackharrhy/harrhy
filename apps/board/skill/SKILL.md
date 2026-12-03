---
name: board
description: Report what you are doing to Jack's status board, a small always-on-top window on his screen, using the `board` command. Use at the start of any task that takes more than a minute, whenever you are blocked and need Jack, and when you finish. Also use when Jack mentions "the board".
---

# Board

Jack keeps a small window on his screen that shows what each agent is doing. You report to it
with one shell command. It is how he keeps track of several agents at once, so keep your line
true: a stale "working" is worse than no line.

## Commands

```sh
board set   <you> <what you are doing>      # blue: working
board ask   <you> <question, where to look> # orange and flashing: you need Jack
board done  <you> [short result]            # green: finished
board todo  <you> <item>                    # add to your own short list
board check <you> <n>                       # remove item n from your list
board show                                  # print the whole board
```

`<you>` is your name on the board. Pick one short lowercase name and keep it for the whole
session (`sec`, `antigravity`). If Jack gave you a name, use that.

## When to use each

- **Starting something that takes more than a minute:** `board set`. One line, plain words,
  what a person glancing over would want to know. Update it when the task changes.
- **Blocked on Jack, or you asked him a question:** `board ask`, every time. This is the
  important one. The card flashes until he clicks it. Say where to look:
  `board ask sec "approve the plan in the terminal pane"`.
- **Finished:** `board done`, with the result in a few words. Never leave a `set` behind.
- **A few next steps worth showing:** `board todo`. Keep the list short and remove items as
  you finish them with `board check`. Finished items should disappear, not pile up.

## Rules

- Never put secrets, tokens, passwords or personal data on the board.
- One line per update. No markdown, no line breaks.
- Only edit your own line and your own list. Read others with `board show`.
- The board is a signal, not a report. Still give Jack the full answer in the conversation.
- If `board` is not on your PATH, say so once and carry on without it.

## Example

```sh
board set antigravity "rebasing PR 1838 on main"
board todo antigravity "re-run the feature API tests"
board ask antigravity "tests fail on main too: fix here or separately? see chat"
board done antigravity "PR 1838 rebased and green"
```

Source and how it works: `~/repos/personal/board/README.md`.
