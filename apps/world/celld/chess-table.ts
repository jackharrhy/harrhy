import { Chess, type PieceSymbol, type Square } from "chess.js";
import {
  chessBot,
  type ChessCommand,
  type ChessState,
} from "../shared/chess-wire.ts";

const pieceValue: Record<PieceSymbol, number> = {
  q: 9,
  r: 5,
  b: 3,
  n: 3,
  p: 1,
  k: 0,
};

export function createChessTable(
  table: ChessState["table"],
  random = Math.random,
) {
  let botDue: number | undefined;
  const game = new Chess();
  let seats: string[] = [];
  let turnToken = 0;
  let lastMove: string | undefined;
  let lastMoveSquares: [Square, Square] | undefined;
  let terminatedResult: string | null = null;
  let drawOffer: string | null = null;
  const rematchReady = new Set<string>();
  function snapshot(): ChessState {
    const result =
      terminatedResult ??
      (game.isCheckmate()
        ? `Checkmate · ${game.turn() === "w" ? "Black" : "White"} wins`
        : game.isStalemate()
          ? "Draw · stalemate"
          : game.isThreefoldRepetition()
            ? "Draw · repetition"
            : game.isInsufficientMaterial()
              ? "Draw · insufficient material"
              : game.isDrawByFiftyMoves()
                ? "Draw · fifty moves"
                : null);
    const turn =
      seats.length === 2 && !result ? seats[game.turn() === "w" ? 0 : 1] : null;
    const pieces = game
      .board()
      .flat()
      .filter((p) => p !== null);
    const check = game.isCheck();
    const checkSquare = check
      ? pieces.find((p) => p.type === "k" && p.color === game.turn())?.square
      : undefined;
    const verboseHistory = game.history({ verbose: true });
    const captured: { w: PieceSymbol[]; b: PieceSymbol[] } = { w: [], b: [] };
    for (const entry of verboseHistory) {
      if (entry.captured) captured[entry.color].push(entry.captured);
    }
    captured.w.sort((a, b) => pieceValue[b] - pieceValue[a]);
    captured.b.sort((a, b) => pieceValue[b] - pieceValue[a]);
    let materialDiff = 0;
    for (const piece of pieces) {
      const val = pieceValue[piece.type];
      materialDiff += piece.color === "w" ? val : -val;
    }
    return {
      type: "chess",
      table,
      seats: [...seats],
      turn,
      turnToken,
      pieces,
      legal: turn ? game.moves({ verbose: true }).map((m) => m.lan) : [],
      check,
      ...(checkSquare ? { checkSquare } : {}),
      result,
      lastMove,
      ...(lastMoveSquares ? { lastMoveSquares } : {}),
      moves: verboseHistory.map((m) => m.san),
      captured,
      materialDiff,
      drawOffer,
      rematchReady: [...rematchReady],
    };
  }
  let state = snapshot();
  function update() {
    turnToken++;
    return (state = snapshot());
  }
  function reset() {
    botDue = undefined;
    game.reset();
    lastMove = undefined;
    lastMoveSquares = undefined;
    terminatedResult = null;
    drawOffer = null;
    rematchReady.clear();
    return update();
  }
  function leave(id: string) {
    if (!seats.includes(id)) return;
    seats = seats.filter((p) => p !== id && p !== chessBot);
    return reset();
  }
  function move(lan: string) {
    const executed = game.move({
      from: lan.slice(0, 2),
      to: lan.slice(2, 4),
      promotion: lan[4],
    });
    lastMove = executed.san;
    lastMoveSquares = [executed.from, executed.to];
    drawOffer = null;
    return update();
  }
  function command(id: string, cmd: ChessCommand) {
    switch (cmd.type) {
      case "chess-join": {
        if (seats.length >= 2 || seats.includes(id)) return;
        const wantBot = cmd.withBot ?? table.houseBot;
        if (seats.length === 0) {
          seats.push(id);
          if (wantBot) seats.push(chessBot);
        } else {
          seats.push(id);
        }
        return update();
      }
      case "chess-leave":
        return leave(id);
      case "chess-bot": {
        if (
          cmd.turnToken !== turnToken ||
          state.result !== null ||
          state.moves.length > 0
        )
          return;
        if (cmd.enabled) {
          if (seats.length !== 1 || seats[0] !== id) return;
          seats.push(chessBot);
          return update();
        }
        if (seats.length !== 2 || seats[0] !== id || seats[1] !== chessBot)
          return;
        seats = [id];
        botDue = undefined;
        return update();
      }
      case "chess-resign": {
        if (
          !seats.includes(id) ||
          seats.length !== 2 ||
          state.result !== null ||
          cmd.turnToken !== turnToken
        )
          return;
        const color = seats[0] === id ? "White" : "Black";
        const winner = color === "White" ? "Black" : "White";
        terminatedResult = `${color} resigned · ${winner} wins`;
        botDue = undefined;
        drawOffer = null;
        return update();
      }
      case "chess-draw-offer": {
        if (
          !seats.includes(id) ||
          seats.length !== 2 ||
          state.result !== null ||
          seats.includes(chessBot) ||
          cmd.turnToken !== turnToken ||
          drawOffer === id
        )
          return;
        drawOffer = id;
        return (state = snapshot());
      }
      case "chess-draw-respond": {
        if (
          !seats.includes(id) ||
          drawOffer === null ||
          drawOffer === id ||
          state.result !== null ||
          cmd.turnToken !== turnToken
        )
          return;
        drawOffer = null;
        if (cmd.accept) {
          terminatedResult = "Draw · agreement";
          return update();
        }
        return (state = snapshot());
      }
      case "chess-rematch": {
        if (!seats.includes(id) || !state.result || cmd.turnToken !== turnToken)
          return;
        if (seats.includes(chessBot) || seats.length < 2) return reset();
        if (rematchReady.has(id)) return;
        rematchReady.add(id);
        if (rematchReady.size >= 2) return reset();
        return (state = snapshot());
      }
      case "chess-move":
        if (
          id !== state.turn ||
          cmd.turnToken !== turnToken ||
          !state.legal.includes(cmd.move)
        )
          return;
        return move(cmd.move);
    }
  }
  return {
    kind: "chess" as const,
    table,
    command,
    snapshot: () => state,
    hasSeat: (id: string) => seats.includes(id),
    leave,
    tick(now: number) {
      if (state.turn !== chessBot) return;
      if (!state.legal.length) return;
      botDue ??= now + 700 + random() * 1000;
      if (now < botDue) return;
      botDue = undefined;
      return move(state.legal[Math.floor(random() * state.legal.length)]);
    },
  };
}
