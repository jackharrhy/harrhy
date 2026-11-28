import type { Color, PieceSymbol } from "chess.js";
import {
  chessBot,
  type ChessCommand,
  type ChessState,
} from "../shared/chess-wire.ts";

const WHITE_GLYPHS: Record<PieceSymbol, string> = {
  k: "♔",
  q: "♕",
  r: "♖",
  b: "♗",
  n: "♘",
  p: "♙",
};

const BLACK_GLYPHS: Record<PieceSymbol, string> = {
  k: "♚",
  q: "♛",
  r: "♜",
  b: "♝",
  n: "♞",
  p: "♟",
};

function pieceGlyph(type: PieceSymbol, color: Color): string {
  return (color === "w" ? WHITE_GLYPHS : BLACK_GLYPHS)[type];
}

export function formatCapturedRow(
  pieces: readonly PieceSymbol[],
  capturedPieceColor: Color,
  advantage: number,
): string {
  const glyphs = pieces.map((p) => pieceGlyph(p, capturedPieceColor)).join("");
  if (advantage > 0)
    return glyphs ? `${glyphs} +${advantage}` : `+${advantage}`;
  return glyphs || "—";
}

export type MovePair = {
  moveNumber: number;
  white: string;
  black?: string;
};

export function formatMovePairs(moves: readonly string[]): MovePair[] {
  const pairs: MovePair[] = [];
  for (let i = 0; i < moves.length; i += 2) {
    pairs.push({
      moveNumber: i / 2 + 1,
      white: moves[i]!,
      ...(moves[i + 1] !== undefined ? { black: moves[i + 1] } : {}),
    });
  }
  return pairs;
}

function seatLabel(
  id: string | undefined,
  roster: ReadonlyMap<string, string>,
): string {
  if (!id) return "Open seat";
  if (id === chessBot) return "Bot";
  return roster.get(id) ?? id.slice(0, 6);
}

export function formatChessStatus({
  chess,
  me,
  isSeated,
  roster,
  selectedSquare,
  pendingPromotion,
}: {
  chess: ChessState;
  me: string;
  isSeated: boolean;
  roster: ReadonlyMap<string, string>;
  selectedSquare?: string;
  pendingPromotion?: readonly string[];
}): string {
  const color = chess.seats[0] === me ? "White" : "Black";
  const activeColor =
    chess.turn === chess.seats[0]
      ? "White"
      : chess.turn === chess.seats[1]
        ? "Black"
        : null;
  let label = chess.result;
  if (!label) {
    if (chess.seats.length < 2) label = "Waiting for a player";
    else if (chess.turn === me) label = "Your move";
    else if (isSeated) label = "Opponent’s move";
    else {
      const activeName = chess.turn ? seatLabel(chess.turn, roster) : "";
      label = activeColor
        ? `${activeColor} (${activeName}) to move`
        : "Game in progress";
    }
  }
  const hasBot = chess.seats.includes(chessBot);
  const modeLabel =
    hasBot || (chess.table.houseBot && chess.seats.length === 0)
      ? "Bot chess · "
      : "Human chess · ";
  const parts = [modeLabel + (isSeated ? `${color} · ` : "") + label];
  if (chess.check && !chess.result) parts.push("Check");
  if (chess.drawOffer && !chess.result && isSeated) {
    parts.push(
      chess.drawOffer === me ? "Draw offered" : "Opponent offered a draw",
    );
  }
  if (chess.result && isSeated && chess.rematchReady.length > 0) {
    if (chess.rematchReady.includes(me)) parts.push("Waiting for opponent");
    else parts.push("Opponent wants a rematch");
  }
  if (isSeated && chess.turn === me && !chess.result) {
    parts.push(
      pendingPromotion
        ? "Choose a promotion piece"
        : selectedSquare
          ? `${selectedSquare} → choose a destination`
          : "Select a piece",
    );
  }
  return parts.join(" · ");
}

export function createChessHud(
  root: HTMLElement,
  {
    signal,
    sendCommand,
    roster,
    onClearSelection,
    onWatch,
    onWatchExit,
    onJoin,
  }: {
    signal: AbortSignal;
    sendCommand: (command: ChessCommand) => void;
    roster: ReadonlyMap<string, string>;
    onClearSelection: () => void;
    onWatch: (tableId: string) => void;
    onWatchExit: () => void;
    onJoin: (chess: ChessState, withBot?: boolean) => void;
  },
) {
  const chessControls = root.querySelector<HTMLElement>("#chess-controls")!;
  const chessStatus = root.querySelector<HTMLElement>("#chess-status")!;
  const chessCaptured = root.querySelector<HTMLElement>("#chess-captured")!;
  const chessMoves = root.querySelector<HTMLOListElement>("#chess-moves")!;
  const chessJoin = root.querySelector<HTMLButtonElement>("#chess-join")!;
  const chessBotBtn = root.querySelector<HTMLButtonElement>("#chess-bot")!;
  const chessWatch = root.querySelector<HTMLButtonElement>("#chess-watch")!;
  const chessWatchExit =
    root.querySelector<HTMLButtonElement>("#chess-watch-exit")!;
  const chessDrawOffer =
    root.querySelector<HTMLButtonElement>("#chess-draw-offer")!;
  const chessDrawAccept =
    root.querySelector<HTMLButtonElement>("#chess-draw-accept")!;
  const chessDrawDecline = root.querySelector<HTMLButtonElement>(
    "#chess-draw-decline",
  )!;
  const chessResign = root.querySelector<HTMLButtonElement>("#chess-resign")!;
  const chessResignConfirm = root.querySelector<HTMLButtonElement>(
    "#chess-resign-confirm",
  )!;
  const chessResignCancel = root.querySelector<HTMLButtonElement>(
    "#chess-resign-cancel",
  )!;
  const chessRematch = root.querySelector<HTMLButtonElement>("#chess-rematch")!;
  const chessLeave = root.querySelector<HTMLButtonElement>("#chess-leave")!;

  let activeChess: ChessState | undefined;
  let resignConfirming = false;
  let lastMovesKey = "";
  let lastCapturedKey = "";

  const resetLocalState = () => {
    resignConfirming = false;
  };

  chessJoin.addEventListener(
    "click",
    () => {
      if (activeChess) onJoin(activeChess, false);
    },
    { signal },
  );
  chessBotBtn.addEventListener(
    "click",
    () => {
      if (!activeChess) return;
      const hasBot = activeChess.seats.includes(chessBot);
      if (activeChess.seats.length === 0) {
        onJoin(activeChess, true);
      } else {
        sendCommand({
          type: "chess-bot",
          tableId: activeChess.table.id,
          turnToken: activeChess.turnToken,
          enabled: !hasBot,
        });
      }
    },
    { signal },
  );
  chessWatch.addEventListener(
    "click",
    () => {
      if (activeChess) onWatch(activeChess.table.id);
    },
    { signal },
  );
  chessWatchExit.addEventListener(
    "click",
    () => {
      onWatchExit();
    },
    { signal },
  );
  chessDrawOffer.addEventListener(
    "click",
    () => {
      if (!activeChess) return;
      sendCommand({
        type: "chess-draw-offer",
        tableId: activeChess.table.id,
        turnToken: activeChess.turnToken,
      });
    },
    { signal },
  );
  chessDrawAccept.addEventListener(
    "click",
    () => {
      if (!activeChess) return;
      sendCommand({
        type: "chess-draw-respond",
        tableId: activeChess.table.id,
        turnToken: activeChess.turnToken,
        accept: true,
      });
    },
    { signal },
  );
  chessDrawDecline.addEventListener(
    "click",
    () => {
      if (!activeChess) return;
      sendCommand({
        type: "chess-draw-respond",
        tableId: activeChess.table.id,
        turnToken: activeChess.turnToken,
        accept: false,
      });
    },
    { signal },
  );
  chessResign.addEventListener(
    "click",
    () => {
      resignConfirming = true;
      if (activeChess) renderControlsOnly(activeChess);
    },
    { signal },
  );
  chessResignCancel.addEventListener(
    "click",
    () => {
      resignConfirming = false;
      if (activeChess) renderControlsOnly(activeChess);
    },
    { signal },
  );
  chessResignConfirm.addEventListener(
    "click",
    () => {
      if (!activeChess) return;
      resignConfirming = false;
      onClearSelection();
      sendCommand({
        type: "chess-resign",
        tableId: activeChess.table.id,
        turnToken: activeChess.turnToken,
      });
    },
    { signal },
  );
  chessRematch.addEventListener(
    "click",
    () => {
      if (!activeChess) return;
      onClearSelection();
      sendCommand({
        type: "chess-rematch",
        tableId: activeChess.table.id,
        turnToken: activeChess.turnToken,
      });
    },
    { signal },
  );
  chessLeave.addEventListener(
    "click",
    () => {
      if (!activeChess) return;
      resignConfirming = false;
      onClearSelection();
      sendCommand({
        type: "chess-leave",
        tableId: activeChess.table.id,
      });
    },
    { signal },
  );

  let currentMe = "";
  let currentWatching = false;
  function renderControlsOnly(chess: ChessState) {
    const isSeated = chess.seats.includes(currentMe);
    const hasBot = chess.seats.includes(chessBot);
    const inProgress = chess.seats.length === 2 && !chess.result;
    if (!inProgress || !isSeated) resignConfirming = false;

    chessJoin.hidden = isSeated || chess.seats.length >= 2;
    chessJoin.textContent = currentWatching ? "Take seat" : "Join table";

    const canToggleBot =
      !chess.result &&
      chess.moves.length === 0 &&
      ((!isSeated && chess.seats.length === 0) ||
        (isSeated && chess.seats.length === 1) ||
        (isSeated &&
          chess.seats.length === 2 &&
          chess.seats[0] === currentMe &&
          hasBot));
    chessBotBtn.hidden = !canToggleBot;
    chessBotBtn.textContent = hasBot ? "Remove bot" : "Play bot";

    chessWatch.hidden = isSeated || currentWatching;
    chessWatchExit.hidden = isSeated || !currentWatching;

    const incomingDraw =
      isSeated &&
      inProgress &&
      !hasBot &&
      chess.drawOffer !== null &&
      chess.drawOffer !== currentMe;
    const canOfferDraw =
      isSeated && inProgress && !hasBot && chess.drawOffer === null;
    chessDrawOffer.hidden = !canOfferDraw;
    chessDrawAccept.hidden = !incomingDraw;
    chessDrawDecline.hidden = !incomingDraw;

    chessResign.hidden = !(isSeated && inProgress && !resignConfirming);
    chessResignConfirm.hidden = !(isSeated && inProgress && resignConfirming);
    chessResignCancel.hidden = !(isSeated && inProgress && resignConfirming);

    const meRematchReady = chess.rematchReady.includes(currentMe);
    chessRematch.hidden = !(isSeated && chess.result);
    chessRematch.disabled = meRematchReady;
    chessRematch.textContent = meRematchReady ? "Waiting…" : "Rematch";
    chessLeave.hidden = !isSeated;
  }

  function render({
    chess,
    me,
    visible,
    isWatching,
    selectedSquare,
    pendingPromotion,
  }: {
    chess: ChessState | undefined;
    me: string;
    visible: boolean;
    isWatching: boolean;
    selectedSquare?: string;
    pendingPromotion?: readonly string[];
  }) {
    activeChess = chess;
    currentMe = me;
    currentWatching = isWatching;
    chessControls.hidden = !visible || !chess;
    if (!visible || !chess) {
      resignConfirming = false;
      return;
    }

    const isSeated = chess.seats.includes(me);
    const status = formatChessStatus({
      chess,
      me,
      isSeated,
      roster,
      selectedSquare,
      pendingPromotion,
    });
    if (chessStatus.textContent !== status) chessStatus.textContent = status;

    // Captured pieces + material diff
    const whiteName = seatLabel(chess.seats[0], roster);
    const blackName = seatLabel(chess.seats[1], roster);
    const capturedKey = `${chess.captured.w.join(",")}|${chess.captured.b.join(",")}|${chess.materialDiff}|${chess.seats.join(",")}|${JSON.stringify([whiteName, blackName])}`;
    const hasCaptures =
      chess.captured.w.length > 0 || chess.captured.b.length > 0;
    chessCaptured.hidden = !hasCaptures && chess.seats.length < 2;
    if (!chessCaptured.hidden && capturedKey !== lastCapturedKey) {
      lastCapturedKey = capturedKey;
      chessCaptured.replaceChildren();
      const whiteRow = document.createElement("div");
      whiteRow.className = "chess-captured-row";
      whiteRow.textContent = `White (${whiteName}): ${formatCapturedRow(
        chess.captured.w,
        "b",
        chess.materialDiff,
      )}`;
      const blackRow = document.createElement("div");
      blackRow.className = "chess-captured-row";
      blackRow.textContent = `Black (${blackName}): ${formatCapturedRow(
        chess.captured.b,
        "w",
        -chess.materialDiff,
      )}`;
      chessCaptured.append(whiteRow, blackRow);
    }

    // Scrollable paired move history
    const movesKey = chess.moves.join(" ");
    chessMoves.hidden = chess.moves.length === 0;
    if (!chessMoves.hidden && movesKey !== lastMovesKey) {
      lastMovesKey = movesKey;
      const pairs = formatMovePairs(chess.moves);
      const fragment = document.createDocumentFragment();
      for (let i = 0; i < pairs.length; i++) {
        const pair = pairs[i]!;
        const li = document.createElement("li");
        const num = document.createElement("span");
        num.className = "chess-move-num";
        num.textContent = `${pair.moveNumber}.`;
        const wSpan = document.createElement("span");
        wSpan.textContent = pair.white;
        if (i === pairs.length - 1 && pair.black === undefined)
          wSpan.dataset.latest = "";
        const bSpan = document.createElement("span");
        bSpan.textContent = pair.black ?? "";
        if (i === pairs.length - 1 && pair.black !== undefined)
          bSpan.dataset.latest = "";
        li.append(num, wSpan, bSpan);
        fragment.append(li);
      }
      chessMoves.replaceChildren(fragment);
      chessMoves.scrollTop = chessMoves.scrollHeight;
    }

    renderControlsOnly(chess);
  }

  return {
    render,
    resetLocalState,
    isResignConfirming: () => resignConfirming,
    cancelResignConfirm: () => {
      resignConfirming = false;
    },
  };
}
