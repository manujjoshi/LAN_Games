// Pure game rules. No I/O, no sockets, no timers: easy to unit test.
import type { Board, ErrorCode, Mark } from "../shared/types";

export const WIN_LINES: ReadonlyArray<[number, number, number]> = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8], // rows
  [0, 3, 6], [1, 4, 7], [2, 5, 8], // columns
  [0, 4, 8], [2, 4, 6],            // diagonals
];

export interface GameState {
  board: Board;
  turn: Mark;
  winner: Mark | "draw" | null;
  winLine: [number, number, number] | null;
}

export function newGame(firstMover: Mark = "X"): GameState {
  return { board: Array(9).fill(null), turn: firstMover, winner: null, winLine: null };
}

export function checkWinner(board: Board): { mark: Mark; line: [number, number, number] } | null {
  for (const line of WIN_LINES) {
    const [a, b, c] = line;
    const m = board[a];
    if (m && m === board[b] && m === board[c]) return { mark: m, line };
  }
  return null;
}

export const isFull = (board: Board) => board.every((c) => c !== null);

export type MoveResult =
  | { ok: true; state: GameState }
  | { ok: false; error: Extract<ErrorCode, "GAME_OVER" | "NOT_YOUR_TURN" | "OUT_OF_RANGE" | "CELL_TAKEN"> };

/** Validates and applies a move. Never mutates the input state. */
export function applyMove(state: GameState, cell: unknown, mark: Mark): MoveResult {
  if (state.winner) return { ok: false, error: "GAME_OVER" };
  if (typeof cell !== "number" || !Number.isInteger(cell) || cell < 0 || cell > 8)
    return { ok: false, error: "OUT_OF_RANGE" };
  if (mark !== state.turn) return { ok: false, error: "NOT_YOUR_TURN" };
  if (state.board[cell] !== null) return { ok: false, error: "CELL_TAKEN" };

  const board = state.board.slice();
  board[cell] = mark;
  const win = checkWinner(board);
  if (win) return { ok: true, state: { board, turn: mark, winner: win.mark, winLine: win.line } };
  if (isFull(board)) return { ok: true, state: { board, turn: mark, winner: "draw", winLine: null } };
  return { ok: true, state: { board, turn: mark === "X" ? "O" : "X", winner: null, winLine: null } };
}
