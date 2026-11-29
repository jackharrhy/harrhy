import assert from "node:assert/strict";
import test from "node:test";
import { parseResumeToken } from "../shared/protocol.ts";
import { parsePoolCommand } from "../shared/pool-wire.ts";
import { validateChessCommand } from "../shared/chess-wire.ts";

test("only an explicit hello with an opaque v4 token can resume", () => {
  const resumeToken = crypto.randomUUID();
  assert.equal(
    parseResumeToken(JSON.stringify({ type: "hello", resumeToken })),
    resumeToken,
  );
  assert.equal(
    parseResumeToken(JSON.stringify({ type: "pool-join", resumeToken })),
    null,
  );
  assert.equal(
    parseResumeToken(
      JSON.stringify({ type: "hello", resumeToken: "house-bot" }),
    ),
    null,
  );
});

test("cue presence permits zero power; striking does not", () => {
  const cue = {
    type: "pool-cue",
    tableId: "east",
    yaw: 0,
    power: 0,
    turnToken: 5,
  };
  assert.deepEqual(parsePoolCommand(JSON.stringify(cue)), cue);
  assert.equal(
    parsePoolCommand(JSON.stringify({ ...cue, type: "pool-shot" })),
    null,
  );
  assert.equal(parsePoolCommand(JSON.stringify({ ...cue, yaw: null })), null);
  assert.equal(
    parsePoolCommand(JSON.stringify({ ...cue, turnToken: -1 })),
    null,
  );
});

test("pool-cue placement and pool-bot validation", () => {
  const withPlacement = {
    type: "pool-cue",
    tableId: "hall-table",
    yaw: 0,
    power: 0,
    turnToken: 2,
    placement: { x: 0.25, z: -0.5 },
  };
  assert.deepEqual(
    parsePoolCommand(JSON.stringify(withPlacement)),
    withPlacement,
  );
  assert.equal(
    parsePoolCommand(
      JSON.stringify({
        ...withPlacement,
        placement: { x: 5, z: 0 },
      }),
    ),
    null,
  );
  assert.equal(
    parsePoolCommand(
      JSON.stringify({
        ...withPlacement,
        placement: { x: "bad", z: 0 },
      }),
    ),
    null,
  );
  assert.deepEqual(
    parsePoolCommand(
      JSON.stringify({
        type: "pool-bot",
        tableId: "moss-table",
        enabled: true,
      }),
    ),
    { type: "pool-bot", tableId: "moss-table", enabled: true },
  );
  assert.equal(
    parsePoolCommand(
      JSON.stringify({
        type: "pool-bot",
        tableId: "moss-table",
        enabled: "yes",
      }),
    ),
    null,
  );
});

test("chess command wire validation covers resign, draw, bot, and rejections", () => {
  assert.deepEqual(
    validateChessCommand({
      type: "chess-join",
      tableId: "chess-table",
      withBot: false,
    }),
    { type: "chess-join", tableId: "chess-table", withBot: false },
  );
  assert.equal(
    validateChessCommand({
      type: "chess-join",
      tableId: "chess-table",
      withBot: "nope",
    }),
    null,
  );
  assert.deepEqual(
    validateChessCommand({
      type: "chess-bot",
      tableId: "chess-table",
      turnToken: 3,
      enabled: true,
    }),
    { type: "chess-bot", tableId: "chess-table", turnToken: 3, enabled: true },
  );
  assert.deepEqual(
    validateChessCommand({
      type: "chess-resign",
      tableId: "chess-table",
      turnToken: 3,
    }),
    { type: "chess-resign", tableId: "chess-table", turnToken: 3 },
  );
  assert.deepEqual(
    validateChessCommand({
      type: "chess-draw-offer",
      tableId: "chess-table",
      turnToken: 3,
    }),
    { type: "chess-draw-offer", tableId: "chess-table", turnToken: 3 },
  );
  assert.deepEqual(
    validateChessCommand({
      type: "chess-draw-respond",
      tableId: "chess-table",
      turnToken: 3,
      accept: true,
    }),
    {
      type: "chess-draw-respond",
      tableId: "chess-table",
      turnToken: 3,
      accept: true,
    },
  );
  assert.equal(
    validateChessCommand({
      type: "chess-draw-respond",
      tableId: "chess-table",
      turnToken: 1.5,
      accept: true,
    }),
    null,
  );
  assert.equal(
    validateChessCommand({
      type: "chess-move",
      tableId: "../bad",
      turnToken: 1,
      move: "e2e4",
    }),
    null,
  );
});
