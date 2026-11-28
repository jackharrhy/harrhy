import assert from "node:assert/strict";
import test from "node:test";
import { createChessTable } from "../celld/chess-table.ts";
import { chessBot } from "../shared/chess-wire.ts";

const tableId = "chess-table";
const setup = (houseBot = false) =>
  createChessTable(
    { id: tableId, x: 0, y: 0, z: 0, yaw: 0, houseBot },
    () => 0.5,
  );

test("chess requires two seats and enforces turn, legality and checkmate", () => {
  const game = setup();
  game.command("white", { type: "chess-join", tableId });
  assert.equal(game.snapshot().turn, null);
  game.command("black", { type: "chess-join", tableId });
  const move = (
    id: string,
    lan: string,
    turnToken = game.snapshot().turnToken,
  ) => game.command(id, { type: "chess-move", tableId, move: lan, turnToken });
  assert.equal(move("black", "e7e5"), undefined);
  assert.equal(move("white", "e2e5"), undefined);
  assert.equal(move("white", "f2f3", 0), undefined);
  assert.ok(move("white", "f2f3"));
  assert.ok(move("black", "e7e5"));
  assert.ok(move("white", "g2g4"));
  assert.match(move("black", "d8h4")?.result ?? "", /Checkmate.*Black/);
  assert.equal(game.snapshot().checkSquare, "e1");
  const firstRematch = game.command("white", {
    type: "chess-rematch",
    tableId,
    turnToken: game.snapshot().turnToken,
  });
  assert.deepEqual(firstRematch?.rematchReady, ["white"]);
  assert.equal(firstRematch?.turn, null);
  const secondRematch = game.command("black", {
    type: "chess-rematch",
    tableId,
    turnToken: game.snapshot().turnToken,
  });
  assert.equal(secondRematch?.turn, "white");
  assert.deepEqual(secondRematch?.rematchReady, []);
  assert.deepEqual(secondRematch?.moves, []);
});

test("only the bot table auto-seats a bot and delays its legal reply", () => {
  const game = setup(true);
  assert.deepEqual(
    game.command("white", { type: "chess-join", tableId })?.seats,
    ["white", chessBot],
  );
  assert.equal(
    game.command("stranger", { type: "chess-join", tableId }),
    undefined,
  );
  const token = game.snapshot().turnToken;
  const pending = game.command("white", {
    type: "chess-move",
    tableId,
    turnToken: token,
    move: "e2e4",
  });
  assert.equal(pending?.turn, chessBot);
  assert.equal(game.tick(100), undefined);
  assert.equal(game.tick(1299), undefined);
  const reply = game.tick(1300);
  assert.equal(reply?.turnToken, token + 2);
  assert.equal(reply?.turn, "white");
  assert.equal(reply?.pieces.find((p) => p.square === "e4")?.type, "p");
  assert.deepEqual(game.leave("white")?.seats, []);
  assert.equal(game.tick(5000), undefined);
});

test("chess tracks captured pieces, promotion materialDiff, lastMoveSquares, moves, and checkSquare", () => {
  const game = setup();
  game.command("white", { type: "chess-join", tableId });
  game.command("black", { type: "chess-join", tableId });
  const move = (id: string, lan: string) =>
    game.command(id, {
      type: "chess-move",
      tableId,
      move: lan,
      turnToken: game.snapshot().turnToken,
    })!;

  // White pawn marches to h8 promoting to Queen via captures on g6/h7/g8? Let's do a clean capture+promotion line:
  // 1. b4 a5 2. bxa5 Rxa5 (capture p for w, p for b) -> simpler: 1. e4 d5 2. exd5 Qxd5 3. Nc3 Qe5+ (check!)
  let state = move("white", "e2e4");
  assert.deepEqual(state.lastMoveSquares, ["e2", "e4"]);
  assert.deepEqual(state.moves, ["e4"]);
  state = move("black", "d7d5");
  state = move("white", "e4d5");
  assert.deepEqual(state.captured, { w: ["p"], b: [] });
  assert.equal(state.materialDiff, 1);
  state = move("black", "d8d5");
  assert.deepEqual(state.captured, { w: ["p"], b: ["p"] });
  assert.equal(state.materialDiff, 0);
  state = move("white", "b1c3");
  state = move("black", "d5e5");
  assert.equal(state.check, true);
  assert.equal(state.checkSquare, "e1");
  // Block check with bishop -> checkSquare clears
  state = move("white", "f1e2");
  assert.equal(state.check, false);
  assert.equal(state.checkSquare, undefined);
  assert.equal(state.moves.length, 7);

  // Also test pawn promotion updates materialDiff accurately on a fresh board.
  const promoGame = setup();
  promoGame.command("white", { type: "chess-join", tableId });
  promoGame.command("black", { type: "chess-join", tableId });
  const pm = (id: string, lan: string) =>
    promoGame.command(id, {
      type: "chess-move",
      tableId,
      move: lan,
      turnToken: promoGame.snapshot().turnToken,
    })!;
  // 1. f4 e5 2. g4 d6 3. fxe5 dxe5 4. a4 Qh4#? No: march h-pawn:
  // 1. h4 g5 2. hxg5 h6 3. g6 f6 4. g7 Rh7 5. gxh8q
  pm("white", "h2h4");
  pm("black", "g7g5");
  pm("white", "h4g5");
  pm("black", "h7h6");
  pm("white", "g5g6");
  pm("black", "f7f6");
  pm("white", "g6g7");
  pm("black", "b8c6");
  const promoted = pm("white", "g7h8q");
  assert.deepEqual(promoted.captured.w, ["r", "p"]);
  // White captured r+p (+6), promoted pawn to queen (+8 net) -> +14!
  assert.equal(promoted.materialDiff, 14);
});

test("chess resign, draw offer/respond, bot rematch, and chess-bot toggle", () => {
  const game = setup();
  game.command("white", { type: "chess-join", tableId });
  game.command("black", { type: "chess-join", tableId });

  // Draw offer disallowed when stale token or repeated by same player; move clears drawOffer.
  const t0 = game.snapshot().turnToken;
  assert.equal(
    game.command("white", {
      type: "chess-draw-offer",
      tableId,
      turnToken: t0 - 1,
    }),
    undefined,
  );
  const offered = game.command("white", {
    type: "chess-draw-offer",
    tableId,
    turnToken: t0,
  })!;
  assert.equal(offered.drawOffer, "white");
  assert.equal(offered.turnToken, t0);
  // White plays e2e4 -> clears drawOffer
  const afterMove = game.command("white", {
    type: "chess-move",
    tableId,
    turnToken: t0,
    move: "e2e4",
  })!;
  assert.equal(afterMove.drawOffer, null);

  // Black offers draw, White declines, then Black offers again and White accepts.
  const t1 = afterMove.turnToken;
  game.command("black", { type: "chess-draw-offer", tableId, turnToken: t1 });
  const declined = game.command("white", {
    type: "chess-draw-respond",
    tableId,
    turnToken: t1,
    accept: false,
  })!;
  assert.equal(declined.drawOffer, null);
  assert.equal(declined.result, null);
  assert.equal(declined.turnToken, t1);

  game.command("black", { type: "chess-draw-offer", tableId, turnToken: t1 });
  const accepted = game.command("white", {
    type: "chess-draw-respond",
    tableId,
    turnToken: t1,
    accept: true,
  })!;
  assert.equal(accepted.result, "Draw · agreement");
  assert.equal(accepted.turn, null);

  // Resign test & bot instant rematch + bot toggle.
  const botGame = setup(false);
  botGame.command("white", {
    type: "chess-join",
    tableId,
    withBot: false,
  });
  assert.deepEqual(botGame.snapshot().seats, ["white"]);
  const enabledBot = botGame.command("white", {
    type: "chess-bot",
    tableId,
    turnToken: botGame.snapshot().turnToken,
    enabled: true,
  })!;
  assert.deepEqual(enabledBot.seats, ["white", chessBot]);
  // Cannot offer draw vs bot.
  assert.equal(
    botGame.command("white", {
      type: "chess-draw-offer",
      tableId,
      turnToken: enabledBot.turnToken,
    }),
    undefined,
  );
  // Resign ends game immediately.
  const resigned = botGame.command("white", {
    type: "chess-resign",
    tableId,
    turnToken: enabledBot.turnToken,
  })!;
  assert.equal(resigned.result, "White resigned · Black wins");
  assert.equal(botGame.tick(5000), undefined);
  // Instant rematch vs bot.
  const rematched = botGame.command("white", {
    type: "chess-rematch",
    tableId,
    turnToken: resigned.turnToken,
  })!;
  assert.equal(rematched.result, null);
  assert.equal(rematched.turn, "white");
  // Toggle bot off before first move.
  const disabledBot = botGame.command("white", {
    type: "chess-bot",
    tableId,
    turnToken: rematched.turnToken,
    enabled: false,
  })!;
  assert.deepEqual(disabledBot.seats, ["white"]);
  assert.equal(disabledBot.turn, null);
});
