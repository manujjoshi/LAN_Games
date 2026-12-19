// Snakes & Ladders board layout, shared so the client can draw exactly what the server plays.
export const BOARD_SIZE = 100;

/** head -> tail (landing on the head slides you down) */
export const SNAKES: Readonly<Record<number, number>> = {
  16: 6, 47: 26, 49: 11, 56: 53, 62: 19, 64: 60, 87: 24, 93: 73, 95: 75, 98: 78,
};

/** bottom -> top (landing on the bottom climbs you up) */
export const LADDERS: Readonly<Record<number, number>> = {
  1: 38, 4: 14, 9: 31, 21: 42, 28: 84, 36: 44, 51: 67, 71: 91, 80: 100,
};

/** Row/col of a square (1-100) with row 0 at the BOTTOM, zig-zag numbering. */
export function squareToGrid(n: number): { row: number; col: number } {
  const i = n - 1;
  const row = Math.floor(i / 10);
  const c = i % 10;
  return { row, col: row % 2 === 0 ? c : 9 - c };
}
