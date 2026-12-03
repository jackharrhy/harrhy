//! Pure-Rust FIDE chess rules engine, LAN move generator/validator, repetition/50-move/
//! insufficient-material detection, deterministic house bot, and `0.15 m` table coordinates.

use serde::{Deserialize, Serialize};

pub const CHESS_TILE_M: f32 = 0.15;
pub const CHESS_HALF_WIDTH_M: f32 = 0.70;
pub const CHESS_BOARD_Y_M: f32 = 0.86;

pub const CASTLE_WK: u8 = 1 << 0;
pub const CASTLE_WQ: u8 = 1 << 1;
pub const CASTLE_BK: u8 = 1 << 2;
pub const CASTLE_BQ: u8 = 1 << 3;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum PieceColor {
    White,
    Black,
}

impl PieceColor {
    pub const fn opposite(self) -> Self {
        match self {
            Self::White => Self::Black,
            Self::Black => Self::White,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum PieceKind {
    Pawn,
    Knight,
    Bishop,
    Rook,
    Queen,
    King,
}

impl PieceKind {
    pub const fn material_value(self) -> i32 {
        match self {
            Self::Queen => 9,
            Self::Rook => 5,
            Self::Bishop | Self::Knight => 3,
            Self::Pawn => 1,
            Self::King => 0,
        }
    }

    pub const fn promo_char(self) -> Option<char> {
        match self {
            Self::Queen => Some('q'),
            Self::Rook => Some('r'),
            Self::Bishop => Some('b'),
            Self::Knight => Some('n'),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct ChessPiece {
    pub color: PieceColor,
    pub kind: PieceKind,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct ChessMove {
    pub from: u8,
    pub to: u8,
    pub promo: Option<PieceKind>,
}

impl ChessMove {
    pub fn to_lan(self) -> String {
        let f0 = (b'a' + (self.from % 8)) as char;
        let r0 = (b'1' + (self.from / 8)) as char;
        let f1 = (b'a' + (self.to % 8)) as char;
        let r1 = (b'1' + (self.to / 8)) as char;
        let mut s = String::with_capacity(5);
        s.push(f0);
        s.push(r0);
        s.push(f1);
        s.push(r1);
        if let Some(p) = self.promo.and_then(PieceKind::promo_char) {
            s.push(p);
        }
        s
    }

    pub fn parse_lan(lan: &str) -> Option<Self> {
        let b = lan.as_bytes();
        if b.len() != 4 && b.len() != 5 {
            return None;
        }
        let f0 = b[0].checked_sub(b'a')?;
        let r0 = b[1].checked_sub(b'1')?;
        let f1 = b[2].checked_sub(b'a')?;
        let r1 = b[3].checked_sub(b'1')?;
        if f0 >= 8 || r0 >= 8 || f1 >= 8 || r1 >= 8 {
            return None;
        }
        let promo = if b.len() == 5 {
            Some(match b[4] {
                b'q' => PieceKind::Queen,
                b'r' => PieceKind::Rook,
                b'b' => PieceKind::Bishop,
                b'n' => PieceKind::Knight,
                _ => return None,
            })
        } else {
            None
        };
        Some(Self {
            from: r0 * 8 + f0,
            to: r1 * 8 + f1,
            promo,
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum ChessOutcome {
    Checkmate { winner: PieceColor },
    Stalemate,
    ThreefoldRepetition,
    InsufficientMaterial,
    FiftyMoveRule,
    Resigned { winner: PieceColor },
    DrawAgreement,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
struct PositionKey {
    #[serde(with = "board64_serde")]
    board: [Option<ChessPiece>; 64],
    turn: PieceColor,
    castling: u8,
    ep_square: Option<u8>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct MoveRecord {
    pub lan: String,
    pub captured: Option<PieceKind>,
    pub gave_check: bool,
    pub is_castle: bool,
    pub is_en_passant: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChessBoardState {
    pub board_id: u32,
    pub house_bot: bool,
    #[serde(with = "board64_serde")]
    pub board: [Option<ChessPiece>; 64],
    pub turn: PieceColor,
    pub castling: u8,
    pub ep_square: Option<u8>,
    pub halfmove_clock: u32,
    pub fullmove_number: u32,
    pub last_move: Option<(u8, u8)>,
    pub history: Vec<MoveRecord>,
    pub outcome: Option<ChessOutcome>,
    position_counts: Vec<(PositionKey, u8)>,
}

mod board64_serde {
    use super::ChessPiece;
    use serde::ser::SerializeTuple;
    use serde::{Deserialize, Deserializer, Serializer};

    pub fn serialize<S: Serializer>(
        board: &[Option<ChessPiece>; 64],
        s: S,
    ) -> Result<S::Ok, S::Error> {
        let mut tup = s.serialize_tuple(64)?;
        for item in board {
            tup.serialize_element(item)?;
        }
        tup.end()
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(
        d: D,
    ) -> Result<[Option<ChessPiece>; 64], D::Error> {
        let v: Vec<Option<ChessPiece>> = Vec::deserialize(d)?;
        v.try_into()
            .map_err(|_| serde::de::Error::custom("expected 64 squares"))
    }
}

impl Default for ChessBoardState {
    fn default() -> Self {
        Self::new(1, false)
    }
}

/// Converts `(file 0..8, rank 0..8)` into board-local `(x, z)` metres (`a1` -> `(-0.525, +0.525)`).
#[inline]
pub fn square_to_local(file: u8, rank: u8) -> (f32, f32) {
    (
        (file as f32 - 3.5) * CHESS_TILE_M,
        (3.5 - rank as f32) * CHESS_TILE_M,
    )
}

/// Converts board-local `(x, z)` metres into `(file 0..8, rank 0..8)` if inside the 8x8 grid.
#[inline]
pub fn local_to_square(x: f32, z: f32) -> Option<(u8, u8)> {
    if !x.is_finite() || !z.is_finite() {
        return None;
    }
    let f = (x / CHESS_TILE_M + 4.0).floor() as i32;
    let r = (4.0 - z / CHESS_TILE_M).floor() as i32;
    if (0..8).contains(&f) && (0..8).contains(&r) {
        Some((f as u8, r as u8))
    } else {
        None
    }
}

#[inline]
pub fn parse_square(name: &str) -> Option<u8> {
    let b = name.as_bytes();
    if b.len() != 2 {
        return None;
    }
    let f = b[0].checked_sub(b'a')?;
    let r = b[1].checked_sub(b'1')?;
    if f < 8 && r < 8 {
        Some(r * 8 + f)
    } else {
        None
    }
}

#[inline]
pub fn format_square(sq: u8) -> String {
    let f = (b'a' + (sq % 8)) as char;
    let r = (b'1' + (sq / 8)) as char;
    format!("{f}{r}")
}

impl ChessBoardState {
    pub fn new(board_id: u32, house_bot: bool) -> Self {
        let mut s = Self {
            board_id,
            house_bot,
            board: Self::startpos_board(),
            turn: PieceColor::White,
            castling: CASTLE_WK | CASTLE_WQ | CASTLE_BK | CASTLE_BQ,
            ep_square: None,
            halfmove_clock: 0,
            fullmove_number: 1,
            last_move: None,
            history: Vec::new(),
            outcome: None,
            position_counts: Vec::new(),
        };
        s.record_position();
        s
    }

    pub fn reset(&mut self) {
        *self = Self::new(self.board_id, self.house_bot);
    }

    fn startpos_board() -> [Option<ChessPiece>; 64] {
        use PieceColor::{Black, White};
        use PieceKind::{Bishop, King, Knight, Pawn, Queen, Rook};
        let back = [Rook, Knight, Bishop, Queen, King, Bishop, Knight, Rook];
        let mut board = [None; 64];
        for (f, &kind) in back.iter().enumerate() {
            board[f] = Some(ChessPiece { color: White, kind });
            board[8 + f] = Some(ChessPiece {
                color: White,
                kind: Pawn,
            });
            board[6 * 8 + f] = Some(ChessPiece {
                color: Black,
                kind: Pawn,
            });
            board[7 * 8 + f] = Some(ChessPiece { color: Black, kind });
        }
        board
    }

    pub fn piece_at(&self, sq: u8) -> Option<ChessPiece> {
        self.board.get(sq as usize).copied().flatten()
    }

    pub fn material_diff(&self) -> i32 {
        self.board
            .iter()
            .flatten()
            .map(|p| {
                let v = p.kind.material_value();
                if p.color == PieceColor::White { v } else { -v }
            })
            .sum()
    }

    pub fn king_square(&self, color: PieceColor) -> Option<u8> {
        self.board
            .iter()
            .position(|p| matches!(p, Some(pc) if pc.color == color && pc.kind == PieceKind::King))
            .map(|i| i as u8)
    }

    pub fn is_square_attacked(&self, sq: u8, by: PieceColor) -> bool {
        is_square_attacked_on(&self.board, sq, by)
    }

    pub fn is_in_check(&self, color: PieceColor) -> bool {
        self.king_square(color)
            .is_some_and(|k| self.is_square_attacked(k, color.opposite()))
    }

    pub fn legal_moves(&self) -> Vec<ChessMove> {
        if self.outcome.is_some() {
            return Vec::new();
        }
        let mut pseudo = Vec::with_capacity(48);
        for sq in 0u8..64 {
            let Some(piece) = self.board[sq as usize] else {
                continue;
            };
            if piece.color != self.turn {
                continue;
            }
            gen_pseudo_moves(&self.board, sq, piece, self.castling, self.ep_square, &mut pseudo);
        }

        let mut legal = Vec::with_capacity(pseudo.len());
        for mv in pseudo {
            if self.is_move_king_safe(mv) {
                legal.push(mv);
            }
        }
        legal
    }

    pub fn legal_moves_lan(&self) -> Vec<String> {
        self.legal_moves().into_iter().map(ChessMove::to_lan).collect()
    }

    fn is_move_king_safe(&self, mv: ChessMove) -> bool {
        let us = self.turn;
        let mut sim = self.board;
        let moving = sim[mv.from as usize];
        // Castling transit check: king cannot start in check or pass through check
        if let Some(ChessPiece {
            kind: PieceKind::King,
            ..
        }) = moving
        {
            let f0 = mv.from % 8;
            let f1 = mv.to % 8;
            if f0.abs_diff(f1) == 2 {
                if is_square_attacked_on(&sim, mv.from, us.opposite()) {
                    return false;
                }
                let mid = (mv.from + mv.to) / 2;
                if is_square_attacked_on(&sim, mid, us.opposite()) {
                    return false;
                }
            }
        }

        apply_board_move(&mut sim, mv, self.ep_square);
        let Some(k_sq) = sim
            .iter()
            .position(|p| matches!(p, Some(pc) if pc.color == us && pc.kind == PieceKind::King))
        else {
            return false;
        };
        !is_square_attacked_on(&sim, k_sq as u8, us.opposite())
    }

    pub fn make_move_lan(&mut self, lan: &str) -> Result<MoveRecord, String> {
        if let Some(outcome) = self.outcome {
            return Err(format!("game already finished: {outcome:?}"));
        }
        let parsed = ChessMove::parse_lan(lan.trim())
            .ok_or_else(|| format!("invalid LAN move `{lan}`"))?;
        let legal = self.legal_moves();
        if !legal.contains(&parsed) {
            return Err(format!("illegal chess move `{lan}`"));
        }

        let piece = self.board[parsed.from as usize].expect("legal move has piece");
        let target_before = self.board[parsed.to as usize];
        let is_ep = piece.kind == PieceKind::Pawn
            && self.ep_square == Some(parsed.to)
            && target_before.is_none();
        let is_castle =
            piece.kind == PieceKind::King && (parsed.from % 8).abs_diff(parsed.to % 8) == 2;
        let captured = if is_ep {
            Some(PieceKind::Pawn)
        } else {
            target_before.map(|p| p.kind)
        };

        let mut next_ep = None;
        if piece.kind == PieceKind::Pawn && (parsed.from / 8).abs_diff(parsed.to / 8) == 2 {
            next_ep = Some((parsed.from + parsed.to) / 2);
        }

        apply_board_move(&mut self.board, parsed, self.ep_square);

        // Update castling rights
        if piece.kind == PieceKind::King {
            match piece.color {
                PieceColor::White => self.castling &= !(CASTLE_WK | CASTLE_WQ),
                PieceColor::Black => self.castling &= !(CASTLE_BK | CASTLE_BQ),
            }
        }
        for sq in [parsed.from, parsed.to] {
            match sq {
                0 => self.castling &= !CASTLE_WQ,
                7 => self.castling &= !CASTLE_WK,
                56 => self.castling &= !CASTLE_BQ,
                63 => self.castling &= !CASTLE_BK,
                _ => {}
            }
        }

        self.ep_square = next_ep;
        if piece.kind == PieceKind::Pawn || captured.is_some() {
            self.halfmove_clock = 0;
        } else {
            self.halfmove_clock += 1;
        }
        if self.turn == PieceColor::Black {
            self.fullmove_number += 1;
        }
        self.turn = self.turn.opposite();
        self.last_move = Some((parsed.from, parsed.to));

        let gave_check = self.is_in_check(self.turn);
        let rec = MoveRecord {
            lan: parsed.to_lan(),
            captured,
            gave_check,
            is_castle,
            is_en_passant: is_ep,
        };
        self.history.push(rec.clone());
        let reps = self.record_position();

        // Check game termination
        let next_legal = self.legal_moves();
        if next_legal.is_empty() {
            self.outcome = Some(if gave_check {
                ChessOutcome::Checkmate {
                    winner: self.turn.opposite(),
                }
            } else {
                ChessOutcome::Stalemate
            });
        } else if reps >= 3 {
            self.outcome = Some(ChessOutcome::ThreefoldRepetition);
        } else if self.halfmove_clock >= 100 {
            self.outcome = Some(ChessOutcome::FiftyMoveRule);
        } else if self.is_insufficient_material() {
            self.outcome = Some(ChessOutcome::InsufficientMaterial);
        }

        Ok(rec)
    }

    pub fn resign(&mut self, loser: PieceColor) {
        if self.outcome.is_none() {
            self.outcome = Some(ChessOutcome::Resigned {
                winner: loser.opposite(),
            });
        }
    }

    pub fn agree_draw(&mut self) {
        if self.outcome.is_none() {
            self.outcome = Some(ChessOutcome::DrawAgreement);
        }
    }

    pub fn pick_bot_move(&self, seed: u64) -> Option<String> {
        let legal = self.legal_moves_lan();
        if legal.is_empty() {
            return None;
        }
        let idx = (seed as usize) % legal.len();
        Some(legal[idx].clone())
    }

    pub fn is_insufficient_material(&self) -> bool {
        let mut white_minors = Vec::new();
        let mut black_minors = Vec::new();
        for (sq, cell) in self.board.iter().enumerate() {
            let Some(p) = cell else { continue };
            match p.kind {
                PieceKind::King => {}
                PieceKind::Pawn | PieceKind::Rook | PieceKind::Queen => return false,
                PieceKind::Bishop | PieceKind::Knight => {
                    let entry = (p.kind, (sq / 8 + sq % 8) % 2 == 0);
                    if p.color == PieceColor::White {
                        white_minors.push(entry);
                    } else {
                        black_minors.push(entry);
                    }
                }
            }
        }
        match (white_minors.len(), black_minors.len()) {
            (0, 0) | (1, 0) | (0, 1) => true,
            (1, 1) => {
                white_minors[0].0 == PieceKind::Bishop
                    && black_minors[0].0 == PieceKind::Bishop
                    && white_minors[0].1 == black_minors[0].1
            }
            _ => false,
        }
    }

    fn position_key(&self) -> PositionKey {
        // FIDE: en passant square is only relevant if a legal en passant capture exists
        let ep_relevant = self.ep_square.filter(|&ep| {
            let ep_f = (ep % 8) as i32;
            let ep_r = (ep / 8) as i32;
            let pawn_r = match self.turn {
                PieceColor::White => ep_r - 1,
                PieceColor::Black => ep_r + 1,
            };
            if !(0..8).contains(&pawn_r) {
                return false;
            }
            [-1i32, 1].into_iter().any(|df| {
                let pf = ep_f + df;
                if !(0..8).contains(&pf) {
                    return false;
                }
                let from = (pawn_r * 8 + pf) as u8;
                matches!(
                    self.board[from as usize],
                    Some(p) if p.color == self.turn && p.kind == PieceKind::Pawn
                ) && self.is_move_king_safe(ChessMove {
                    from,
                    to: ep,
                    promo: None,
                })
            })
        });
        PositionKey {
            board: self.board,
            turn: self.turn,
            castling: self.castling,
            ep_square: ep_relevant,
        }
    }

    fn record_position(&mut self) -> u8 {
        let key = self.position_key();
        if let Some((_, cnt)) = self.position_counts.iter_mut().find(|(k, _)| *k == key) {
            *cnt = cnt.saturating_add(1);
            *cnt
        } else {
            self.position_counts.push((key, 1));
            1
        }
    }
}

fn apply_board_move(board: &mut [Option<ChessPiece>; 64], mv: ChessMove, ep_square: Option<u8>) {
    let mut piece = board[mv.from as usize].take().expect("moving piece exists");
    let is_ep = piece.kind == PieceKind::Pawn
        && ep_square == Some(mv.to)
        && board[mv.to as usize].is_none();
    if is_ep {
        let cap_sq = (mv.from / 8) * 8 + (mv.to % 8);
        board[cap_sq as usize] = None;
    }
    if piece.kind == PieceKind::King && (mv.from % 8).abs_diff(mv.to % 8) == 2 {
        let rank_base = (mv.from / 8) * 8;
        if mv.to % 8 == 6 {
            board[(rank_base + 5) as usize] = board[(rank_base + 7) as usize].take();
        } else if mv.to % 8 == 2 {
            board[(rank_base + 3) as usize] = board[rank_base as usize].take();
        }
    }
    if let Some(promo) = mv.promo {
        piece.kind = promo;
    }
    board[mv.to as usize] = Some(piece);
}

fn gen_pseudo_moves(
    board: &[Option<ChessPiece>; 64],
    sq: u8,
    piece: ChessPiece,
    castling: u8,
    ep_square: Option<u8>,
    out: &mut Vec<ChessMove>,
) {
    let f = (sq % 8) as i32;
    let r = (sq / 8) as i32;
    let us = piece.color;

    match piece.kind {
        PieceKind::Pawn => {
            let (dir, start_r, promo_r) = match us {
                PieceColor::White => (1i32, 1i32, 7i32),
                PieceColor::Black => (-1i32, 6i32, 0i32),
            };
            let push_r = r + dir;
            if (0..8).contains(&push_r) {
                let push_sq = (push_r * 8 + f) as u8;
                if board[push_sq as usize].is_none() {
                    if push_r == promo_r {
                        for promo in [
                            PieceKind::Queen,
                            PieceKind::Rook,
                            PieceKind::Bishop,
                            PieceKind::Knight,
                        ] {
                            out.push(ChessMove {
                                from: sq,
                                to: push_sq,
                                promo: Some(promo),
                            });
                        }
                    } else {
                        out.push(ChessMove {
                            from: sq,
                            to: push_sq,
                            promo: None,
                        });
                        if r == start_r {
                            let dbl_sq = ((r + dir * 2) * 8 + f) as u8;
                            if board[dbl_sq as usize].is_none() {
                                out.push(ChessMove {
                                    from: sq,
                                    to: dbl_sq,
                                    promo: None,
                                });
                            }
                        }
                    }
                }
                for df in [-1i32, 1] {
                    let cf = f + df;
                    if !(0..8).contains(&cf) {
                        continue;
                    }
                    let cap_sq = (push_r * 8 + cf) as u8;
                    let is_enemy = board[cap_sq as usize].is_some_and(|p| p.color != us);
                    let is_ep = ep_square == Some(cap_sq) && board[cap_sq as usize].is_none();
                    if is_enemy || is_ep {
                        if push_r == promo_r {
                            for promo in [
                                PieceKind::Queen,
                                PieceKind::Rook,
                                PieceKind::Bishop,
                                PieceKind::Knight,
                            ] {
                                out.push(ChessMove {
                                    from: sq,
                                    to: cap_sq,
                                    promo: Some(promo),
                                });
                            }
                        } else {
                            out.push(ChessMove {
                                from: sq,
                                to: cap_sq,
                                promo: None,
                            });
                        }
                    }
                }
            }
        }
        PieceKind::Knight => {
            const OFFSETS: [(i32, i32); 8] = [
                (-2, -1),
                (-2, 1),
                (-1, -2),
                (-1, 2),
                (1, -2),
                (1, 2),
                (2, -1),
                (2, 1),
            ];
            for (df, dr) in OFFSETS {
                let nf = f + df;
                let nr = r + dr;
                if (0..8).contains(&nf) && (0..8).contains(&nr) {
                    let to = (nr * 8 + nf) as u8;
                    if board[to as usize].is_none_or(|p| p.color != us) {
                        out.push(ChessMove {
                            from: sq,
                            to,
                            promo: None,
                        });
                    }
                }
            }
        }
        PieceKind::Bishop => {
            gen_rays(board, sq, us, &[(-1, -1), (-1, 1), (1, -1), (1, 1)], out);
        }
        PieceKind::Rook => {
            gen_rays(board, sq, us, &[(-1, 0), (1, 0), (0, -1), (0, 1)], out);
        }
        PieceKind::Queen => {
            gen_rays(
                board,
                sq,
                us,
                &[
                    (-1, -1),
                    (-1, 1),
                    (1, -1),
                    (1, 1),
                    (-1, 0),
                    (1, 0),
                    (0, -1),
                    (0, 1),
                ],
                out,
            );
        }
        PieceKind::King => {
            for df in -1..=1 {
                for dr in -1..=1 {
                    if df == 0 && dr == 0 {
                        continue;
                    }
                    let nf = f + df;
                    let nr = r + dr;
                    if (0..8).contains(&nf) && (0..8).contains(&nr) {
                        let to = (nr * 8 + nf) as u8;
                        if board[to as usize].is_none_or(|p| p.color != us) {
                            out.push(ChessMove {
                                from: sq,
                                to,
                                promo: None,
                            });
                        }
                    }
                }
            }
            // Castling
            match us {
                PieceColor::White if sq == 4 => {
                    if (castling & CASTLE_WK) != 0 && board[5].is_none() && board[6].is_none() {
                        out.push(ChessMove {
                            from: 4,
                            to: 6,
                            promo: None,
                        });
                    }
                    if (castling & CASTLE_WQ) != 0
                        && board[3].is_none()
                        && board[2].is_none()
                        && board[1].is_none()
                    {
                        out.push(ChessMove {
                            from: 4,
                            to: 2,
                            promo: None,
                        });
                    }
                }
                PieceColor::Black if sq == 60 => {
                    if (castling & CASTLE_BK) != 0 && board[61].is_none() && board[62].is_none() {
                        out.push(ChessMove {
                            from: 60,
                            to: 62,
                            promo: None,
                        });
                    }
                    if (castling & CASTLE_BQ) != 0
                        && board[59].is_none()
                        && board[58].is_none()
                        && board[57].is_none()
                    {
                        out.push(ChessMove {
                            from: 60,
                            to: 58,
                            promo: None,
                        });
                    }
                }
                _ => {}
            }
        }
    }
}

fn gen_rays(
    board: &[Option<ChessPiece>; 64],
    sq: u8,
    us: PieceColor,
    dirs: &[(i32, i32)],
    out: &mut Vec<ChessMove>,
) {
    let f = (sq % 8) as i32;
    let r = (sq / 8) as i32;
    for &(df, dr) in dirs {
        let mut nf = f + df;
        let mut nr = r + dr;
        while (0..8).contains(&nf) && (0..8).contains(&nr) {
            let to = (nr * 8 + nf) as u8;
            match board[to as usize] {
                None => out.push(ChessMove {
                    from: sq,
                    to,
                    promo: None,
                }),
                Some(p) => {
                    if p.color != us {
                        out.push(ChessMove {
                            from: sq,
                            to,
                            promo: None,
                        });
                    }
                    break;
                }
            }
            nf += df;
            nr += dr;
        }
    }
}

fn is_square_attacked_on(board: &[Option<ChessPiece>; 64], sq: u8, by: PieceColor) -> bool {
    let f = (sq % 8) as i32;
    let r = (sq / 8) as i32;

    // Pawn attacks
    let pawn_r = match by {
        PieceColor::White => r - 1,
        PieceColor::Black => r + 1,
    };
    if (0..8).contains(&pawn_r) {
        for df in [-1i32, 1] {
            let pf = f + df;
            if (0..8).contains(&pf)
                && matches!(
                    board[(pawn_r * 8 + pf) as usize],
                    Some(p) if p.color == by && p.kind == PieceKind::Pawn
                )
            {
                return true;
            }
        }
    }

    // Knight attacks
    const KNIGHTS: [(i32, i32); 8] = [
        (-2, -1),
        (-2, 1),
        (-1, -2),
        (-1, 2),
        (1, -2),
        (1, 2),
        (2, -1),
        (2, 1),
    ];
    for (df, dr) in KNIGHTS {
        let nf = f + df;
        let nr = r + dr;
        if (0..8).contains(&nf)
            && (0..8).contains(&nr)
            && matches!(
                board[(nr * 8 + nf) as usize],
                Some(p) if p.color == by && p.kind == PieceKind::Knight
            )
        {
            return true;
        }
    }

    // King attacks
    for df in -1..=1 {
        for dr in -1..=1 {
            if df == 0 && dr == 0 {
                continue;
            }
            let nf = f + df;
            let nr = r + dr;
            if (0..8).contains(&nf)
                && (0..8).contains(&nr)
                && matches!(
                    board[(nr * 8 + nf) as usize],
                    Some(p) if p.color == by && p.kind == PieceKind::King
                )
            {
                return true;
            }
        }
    }

    // Orthogonal (Rook / Queen)
    for (df, dr) in [(-1, 0), (1, 0), (0, -1), (0, 1)] {
        let mut nf = f + df;
        let mut nr = r + dr;
        while (0..8).contains(&nf) && (0..8).contains(&nr) {
            if let Some(p) = board[(nr * 8 + nf) as usize] {
                if p.color == by && (p.kind == PieceKind::Rook || p.kind == PieceKind::Queen) {
                    return true;
                }
                break;
            }
            nf += df;
            nr += dr;
        }
    }

    // Diagonal (Bishop / Queen)
    for (df, dr) in [(-1, -1), (-1, 1), (1, -1), (1, 1)] {
        let mut nf = f + df;
        let mut nr = r + dr;
        while (0..8).contains(&nf) && (0..8).contains(&nr) {
            if let Some(p) = board[(nr * 8 + nf) as usize] {
                if p.color == by && (p.kind == PieceKind::Bishop || p.kind == PieceKind::Queen) {
                    return true;
                }
                break;
            }
            nf += df;
            nr += dr;
        }
    }

    false
}
