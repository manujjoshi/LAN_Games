// Ludo geometry + constants shared by server (rules) and client (drawing).
//
// Token position model ("rel", relative to the owner's own start square):
//   -1        in the yard (needs a 6 to come out)
//   0..50     on the 52-square outer ring (0 = the owner's start square)
//   51..55    on the owner's private home column
//   56        home (finished)
import type { Mark } from "./types";

export const YARD = -1;
export const LAST_RING_REL = 50;
export const HOME = 56;
export const TOKENS_PER_PLAYER = 4;
export const RING_LEN = 52;

/** Absolute ring index of each player's start square (opposite sides for 2 players). */
export const START_ABS: Record<Mark, number> = { X: 0, O: 26 };
/** Safe squares: the 4 classic start squares + the 4 star squares. Nobody can be captured here. */
export const SAFE_ABS: ReadonlySet<number> = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

export function absOf(mark: Mark, rel: number): number | null {
  return rel >= 0 && rel <= LAST_RING_REL ? (rel + START_ABS[mark]) % RING_LEN : null;
}

type XY = [number, number];
const row = (cols: number[], r: number): XY[] => cols.map((c) => [c, r]);
const col = (c: number, rows: number[]): XY[] => rows.map((r) => [c, r]);

/** The 52 outer squares (col,row) on a 15x15 grid, clockwise from X's start square. */
export const RING: XY[] = [
  ...row([1, 2, 3, 4, 5], 6),
  ...col(6, [5, 4, 3, 2, 1, 0]),
  [7, 0], [8, 0],
  ...col(8, [1, 2, 3, 4, 5]),
  ...row([9, 10, 11, 12, 13, 14], 6),
  [14, 7], [14, 8],
  ...row([13, 12, 11, 10, 9], 8),
  ...col(8, [9, 10, 11, 12, 13, 14]),
  [7, 14], [6, 14],
  ...col(6, [13, 12, 11, 10, 9]),
  ...row([5, 4, 3, 2, 1, 0], 8),
  [0, 7], [0, 6],
];

/** Home columns (rel 51..55) */
export const HOME_COLUMN: Record<Mark, XY[]> = {
  X: row([1, 2, 3, 4, 5], 7),
  O: row([13, 12, 11, 10, 9], 7),
};

/** Where yard tokens sit, in board units (cell centre = col + 0.5). */
export const YARD_SLOTS: Record<Mark, XY[]> = {
  X: [[1.8, 1.8], [4.2, 1.8], [1.8, 4.2], [4.2, 4.2]],
  O: [[10.8, 10.8], [13.2, 10.8], [10.8, 13.2], [13.2, 13.2]],
};
/** Where finished tokens sit (beside the centre). */
export const HOME_SLOTS: Record<Mark, XY[]> = {
  X: [0, 1, 2, 3].map((k) => [6.55, 6.45 + k * 0.37] as XY),
  O: [0, 1, 2, 3].map((k) => [8.45, 6.45 + k * 0.37] as XY),
};

/** Centre point of a token on the 15x15 board. */
export function tokenXY(mark: Mark, rel: number, index: number): XY {
  if (rel === YARD) return YARD_SLOTS[mark][index];
  if (rel === HOME) return HOME_SLOTS[mark][index];
  if (rel <= LAST_RING_REL) {
    const [c, r] = RING[(rel + START_ABS[mark]) % RING_LEN];
    return [c + 0.5, r + 0.5];
  }
  const [c, r] = HOME_COLUMN[mark][rel - LAST_RING_REL - 1];
  return [c + 0.5, r + 0.5];
}
