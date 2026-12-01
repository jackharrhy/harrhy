import { space } from "@harrhy/ui/styles";
import { Button, Inline, Panel, Text } from "@harrhy/ui/native";
import { themeRoot } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import { DEFAULT_ROOM_ID, getRoom, type RoomId } from "../../shared/rooms";
import { createCanvas } from "../canvas-view";
import { woodTheme } from "../wood";
import { worldStyles } from "../world-styles";

const Canvas = createCanvas();

const documentStyles = css({ margin: 0 });
const hallStyles = css({
  position: "relative",
  height: "100dvh",
  overflow: "hidden",
  "& canvas": {
    width: "100%",
    height: "100%",
    display: "block",
    touchAction: "none",
  },
  "& canvas:focus": { outline: "none" },
});
const hudStyles = css({
  position: "absolute",
  pointerEvents: "none",
  backgroundSize: "auto, 320px",
  left: "max(0.75rem, env(safe-area-inset-left))",
  right: "max(0.75rem, env(safe-area-inset-right))",
  width: "fit-content",
});
const radioHudStyles = css({
  top: "max(0.75rem, env(safe-area-inset-top))",
  marginInlineStart: "auto",
  maxWidth: "min(24rem, calc(100vw - 1.5rem))",
  "& button, & input, & select, & a": { pointerEvents: "auto" },
});
const roomLinkStyles = css({
  color: "inherit",
  textDecoration: "none",
  padding: "0.25rem 0.5rem",
  borderRadius: "4px",
  border: "1px solid currentColor",
  fontSize: "0.8125rem",
  opacity: 0.8,
  "&[aria-current='page']": {
    opacity: 1,
    fontWeight: 700,
  },
});
const stubStyles = css({
  position: "absolute",
  inset: 0,
  display: "grid",
  placeItems: "center",
  pointerEvents: "none",
  "&[hidden]": { display: "none" },
  "& > div": {
    pointerEvents: "auto",
    maxWidth: "26rem",
  },
});
const inputStyles = css({
  bottom: "max(0.75rem, env(safe-area-inset-bottom))",
  marginInlineStart: "auto",
  "& button, & input": { pointerEvents: "auto" },
});
const hintStyles = css({ marginTop: space(0.75), fontSize: "0.8125rem" });
export function HomePage(handle: Handle<{ nonce?: string; roomId?: RoomId }>) {
  return () => {
    const room = getRoom(handle.props.roomId ?? DEFAULT_ROOM_ID);
    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <script
            type="module"
            nonce={handle.props.nonce}
            src="/assets/boot.js"
          />
          <title>{`World | ${room.title}`}</title>
        </head>
        <body mix={[documentStyles, woodTheme, themeRoot]}>
          <main
            id="hall"
            data-room={room.id}
            data-room-kind={room.kind}
            data-mode={
              room.kind === "street"
                ? "street"
                : room.kind === "world-bundle"
                  ? "fps"
                  : "walk"
            }
            mix={[hallStyles, worldStyles]}
          >
            <Canvas />
            <div id="room-transition" aria-hidden="true" />
            <Panel
              id="radio-hud"
              aria-label="World radio"
              mix={[hudStyles, radioHudStyles]}
              hidden
            >
              <Inline>
                <Text id="radio-summary" tone="muted">
                  cozy · Idle
                </Text>
                <Button id="radio-wake" hidden>
                  Wake audio
                </Button>
                <Button
                  id="radio-toggle"
                  aria-expanded="false"
                  aria-controls="radio-drawer"
                >
                  Close
                </Button>
              </Inline>
              <div id="radio-drawer" hidden>
                <div className="radio-station-row">
                  <label htmlFor="radio-room-select">Station</label>
                  <select id="radio-room-select" aria-label="Radio station">
                    <option value="cozy">cozy</option>
                  </select>
                </div>
                <form id="radio-create-form" className="radio-create-form">
                  <input
                    id="radio-create-name"
                    type="text"
                    maxLength={48}
                    placeholder="New station"
                    aria-label="New radio station name"
                  />
                  <Button id="radio-create-btn" type="submit">
                    New station
                  </Button>
                </form>
                <Inline>
                  <Button id="radio-play">Play</Button>
                  <Button id="radio-pause" hidden>
                    Pause
                  </Button>
                  <Button id="radio-sync">Sync</Button>
                  <Button id="radio-nudge-down">-10ms</Button>
                  <Button id="radio-nudge-up">+10ms</Button>
                </Inline>
                <div className="radio-sliders">
                  <label htmlFor="radio-seek">Seek</label>
                  <input
                    id="radio-seek"
                    type="range"
                    min="0"
                    max="0"
                    step="0.1"
                    value="0"
                  />
                  <span id="radio-time">0:00 / 0:00</span>
                  <label htmlFor="radio-volume">Vol</label>
                  <input
                    id="radio-volume"
                    type="range"
                    min="0"
                    max="1"
                    step="0.01"
                    value="1"
                  />
                </div>
                <Inline>
                  <input
                    id="radio-upload-input"
                    type="file"
                    accept="audio/*,video/webm"
                    hidden
                  />
                  <Button id="radio-upload-btn">Add track</Button>
                </Inline>
                <ul id="radio-queue" aria-label="Radio queue" />
                <Text id="radio-telemetry" tone="muted" mix={hintStyles} />
                <Text id="radio-status" tone="muted" mix={hintStyles} />
              </div>
            </Panel>
            <aside id="surface-drawer" aria-label="Surface details" hidden>
              <div className="surface-drawer-header">
                <div>
                  <Text id="surface-title">Surface</Text>
                  <Text id="surface-status" tone="muted" />
                </div>
                <Inline>
                  <Button id="surface-refresh">Refresh</Button>
                  <Button id="surface-close" aria-label="Close surface">
                    Close
                  </Button>
                </Inline>
              </div>
              <div id="surface-body" />
            </aside>
            <div id="room-stub" mix={stubStyles} hidden={room.ready}>
              <Panel aria-label="Room status">
                <Text id="room-stub-title">{room.title}</Text>
                <Text id="room-stub-message" tone="muted" mix={hintStyles}>
                  {room.message ?? "This room is not ready yet."}
                </Text>
                <Inline mix={hintStyles}>
                  <a
                    href="/rooms/hall"
                    data-room-target="hall"
                    mix={roomLinkStyles}
                  >
                    Return to Pool Hall
                  </a>
                </Inline>
              </Panel>
            </div>
            <div
              id="hud-dock"
              aria-label="Movement controls"
              mix={[hudStyles, inputStyles]}
            >
              <Panel id="chess-controls" hidden>
                <Text id="chess-status" aria-live="polite" />
                <div id="chess-captured" hidden />
                <ol id="chess-moves" aria-label="Move history" hidden />
                <Inline>
                  <Button id="chess-join" hidden>
                    Join table
                  </Button>
                  <Button id="chess-bot" hidden>
                    Play bot
                  </Button>
                  <Button id="chess-watch" hidden>
                    Watch
                  </Button>
                  <Button id="chess-watch-exit" hidden>
                    Back to hall
                  </Button>
                  <Button id="chess-draw-offer" hidden>
                    Offer draw
                  </Button>
                  <Button id="chess-draw-accept" hidden>
                    Accept draw
                  </Button>
                  <Button id="chess-draw-decline" hidden>
                    Decline
                  </Button>
                  <Button id="chess-resign" hidden>
                    Resign
                  </Button>
                  <Button id="chess-resign-confirm" hidden>
                    Confirm resign
                  </Button>
                  <Button id="chess-resign-cancel" hidden>
                    Cancel
                  </Button>
                  <Button id="chess-rematch" hidden>
                    Rematch
                  </Button>
                  <Button id="chess-leave" hidden>
                    Leave table
                  </Button>
                </Inline>
                <Inline
                  id="chess-promotion"
                  role="group"
                  aria-label="Promote pawn"
                  hidden
                >
                  <Button data-promotion="q">Queen</Button>
                  <Button data-promotion="r">Rook</Button>
                  <Button data-promotion="b">Bishop</Button>
                  <Button data-promotion="n">Knight</Button>
                  <Button id="chess-promotion-cancel">Cancel</Button>
                </Inline>
              </Panel>
              <Panel id="pool-controls" hidden>
                <Text id="pool-status" aria-live="polite" />
                <Inline>
                  <Button id="pool-join">Join table</Button>
                  <Button id="pool-bot">Play Moss</Button>
                  <Button id="pool-watch" hidden>
                    Watch
                  </Button>
                  <Button id="pool-watch-exit" hidden>
                    Back to hall
                  </Button>
                  <Button id="pool-rematch" hidden>
                    Rematch
                  </Button>
                  <Button id="pool-leave" hidden>
                    Leave table
                  </Button>
                </Inline>
                <div id="pool-shot-controls" hidden>
                  <label for="pool-aim">Aim</label>
                  <input
                    id="pool-aim"
                    type="range"
                    min="-180"
                    max="180"
                    step="1"
                    value="90"
                  />
                  <label for="pool-power">Power</label>
                  <input
                    id="pool-power"
                    type="range"
                    min="0.08"
                    max="1"
                    step="0.01"
                    value="0.55"
                  />
                  <Button id="pool-shoot">Shoot</Button>
                  <Button id="pool-place" hidden>
                    Place cue ball
                  </Button>
                </div>
              </Panel>
              <Panel id="hud-menu-drawer" hidden>
                <Text id="status" role="status" tone="muted">
                  {room.id === "hall"
                    ? "Loading the hall…"
                    : `Loading ${room.title}…`}
                </Text>
                <Text id="controls" mix={hintStyles}>
                  {room.kind === "street"
                    ? "WASD/Arrows move · Click to walk or enter doors · E enter door · R respawn"
                    : room.kind === "world-bundle"
                      ? "Click canvas to look · WASD move · Space jump · C crouch · E use · F/Click grab · R respawn"
                      : "Right-drag to orbit · Click to walk · Scroll to zoom"}
                </Text>
                <Inline mix={hintStyles}>
                  <Button id="hud-radio-open">Radio</Button>
                  <Button id="pool-sound" aria-pressed="false">
                    Sound: Off
                  </Button>
                  <Button id="hud-author-toggle">Author</Button>
                  <Button id="hud-respawn">Respawn</Button>
                  <a href="?renderer=wv" mix={roomLinkStyles}>
                    WebGPU Parity
                  </a>
                </Inline>
              </Panel>
              <Text id="interact-hint" tone="muted" mix={hintStyles} hidden />
              <div className="hud-action-row">
                <Button id="enter" disabled>
                  Click to look
                </Button>
                <Button id="context-action" hidden />
                <Button
                  id="hud-menu-toggle"
                  aria-expanded="false"
                  aria-controls="hud-menu-drawer"
                  aria-label="Menu"
                >
                  ⋯
                </Button>
              </div>
            </div>
            <aside id="author-dock" aria-label="World authoring tools" hidden />
            <span class="reticle" aria-hidden="true" />
          </main>
        </body>
      </html>
    );
  };
}
