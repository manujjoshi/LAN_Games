// Pure Snakes & Ladders rules. The die value is passed in (the server rolls it),
// so every outcome is deterministic and unit-testable.
//
// House rules (kept simple on purpose):
//  - Both players start off the board (square 0); host moves first on game 1.
//  - You must land EXACTLY on 100. A roll that would overshoot means you stay put.
//  - Landing on a snake head slides you down; on a ladder bottom climbs you up (one jump only).
//  - No extra turn for rolling a 6.
import type { ErrorCode, Mark } from "../shared/types";
import { BOARD_SIZE, LADDERS, SNAKES } from "../shared/snakes";

export interface RollInfo {
  mark: Mark;
  die: number;
  from: number;
  /** square after moving the die value, before any snake/ladder (== from if overshoot) */
  landed: number;
  /** final square */
  to: number;
  jump: "snake" | "ladder" | null;
  overshoot: boolean;
}

export interface SnlState {
  pos: Record<Mark, number>;
  turn: Mark;
  winner: Mark | null;
  lastRoll: RollInfo | null;
}

export function newSnl(firstMover: Mark = "X"): SnlState {
  return { pos: { X: 0, O: 0 }, turn: firstMover, winner: null, lastRoll: null };
}

export type RollResult =
  | { ok: true; state: SnlState }
  | { ok: false; error: Extract<ErrorCode, "GAME_OVER" | "NOT_YOUR_TURN"> };

export function applyRoll(state: SnlState, mark: Mark, die: number): RollResult {
  if (state.winner) return { ok: false, error: "GAME_OVER" };
  if (mark !== state.turn) return { ok: false, error: "NOT_YOUR_TURN" };
  if (!Number.isInteger(die) || die < 1 || die > 6) throw new RangeError("die must be 1-6");

  const from = state.pos[mark];
  const target = from + die;
  const overshoot = target > BOARD_SIZE;
  const landed = overshoot ? from : target;

  let to = landed;
  let jump: RollInfo["jump"] = null;
  if (!overshoot) {
    if (SNAKES[landed] !== undefined) { to = SNAKES[landed]; jump = "snake"; }
    else if (LADDERS[landed] !== undefined) { to = LADDERS[landed]; jump = "ladder"; }
  }

  const pos = { ...state.pos, [mark]: to };
  const won = to === BOARD_SIZE;
  return {
    ok: true,
    state: {
      pos,
      turn: won ? mark : mark === "X" ? "O" : "X",
      winner: won ? mark : null,
      lastRoll: { mark, die, from, landed, to, jump, overshoot },
    },
  };
}
