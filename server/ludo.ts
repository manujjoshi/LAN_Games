// Pure Ludo rules (2 players, 4 tokens each). The die is passed in, so it is deterministic to test.
//
// House rules:
//  - A 6 is needed to bring a token out of the yard. Rolling a 6 also gives another roll.
//  - A token moves along its own path: 51 ring squares, then 5 home-column squares, then home.
//    Home must be reached by EXACT roll.
//  - Landing on a ring square holding opponent token(s) captures them (back to the yard),
//    unless the square is safe (start squares and star squares). Own tokens may share a square.
//  - If only one token can move, the server moves it. If none can, the turn passes (or the 6 repeats).
//  - First player with all 4 tokens home wins. (No "three sixes" rule, no extra turn for captures.)
import type { ErrorCode, LudoEventView, LudoView, Mark } from "../shared/types";
import { HOME, SAFE_ABS, TOKENS_PER_PLAYER, YARD, absOf } from "../shared/ludo";

export interface LudoState extends LudoView {
  turn: Mark;
  winner: Mark | null;
}

const other = (m: Mark): Mark => (m === "X" ? "O" : "X");

export function newLudo(firstMover: Mark = "X"): LudoState {
  const yard = () => Array<number>(TOKENS_PER_PLAYER).fill(YARD);
  return { tokens: { X: yard(), O: yard() }, phase: "roll", die: null, legal: [], lastEvent: null, turn: firstMover, winner: null };
}

/** Which of the player's tokens can legally move `die` squares. */
export function legalTokens(tokens: number[], die: number): number[] {
  const out: number[] = [];
  tokens.forEach((rel, i) => {
    if (rel === YARD ? die === 6 : rel < HOME && rel + die <= HOME) out.push(i);
  });
  return out;
}

export type LudoResult =
  | { ok: true; state: LudoState }
  | { ok: false; error: Extract<ErrorCode, "GAME_OVER" | "NOT_YOUR_TURN" | "INVALID_REQUEST"> };

function guard(state: LudoState, mark: Mark, phase: LudoState["phase"]): LudoResult | null {
  if (state.winner) return { ok: false, error: "GAME_OVER" };
  if (mark !== state.turn) return { ok: false, error: "NOT_YOUR_TURN" };
  if (state.phase !== phase) return { ok: false, error: "INVALID_REQUEST" };
  return null;
}

export function applyRoll(state: LudoState, mark: Mark, die: number): LudoResult {
  const bad = guard(state, mark, "roll");
  if (bad) return bad;
  if (!Number.isInteger(die) || die < 1 || die > 6) throw new RangeError("die must be 1-6");

  const legal = legalTokens(state.tokens[mark], die);
  const base = { mark, die, token: null, from: 0, to: 0, captured: 0, auto: false, noMove: false, extraTurn: die === 6 } satisfies LudoEventView;

  if (legal.length === 0) {
    return {
      ok: true,
      state: { ...state, phase: "roll", die: null, legal: [], turn: die === 6 ? mark : other(mark), lastEvent: { ...base, noMove: true } },
    };
  }
  if (legal.length === 1) return { ok: true, state: moveToken(state, mark, legal[0], die, true) };
  // A real choice: wait for the player to pick a token.
  return { ok: true, state: { ...state, phase: "move", die, legal, lastEvent: base } };
}

export function applyPick(state: LudoState, mark: Mark, token: unknown): LudoResult {
  const bad = guard(state, mark, "move");
  if (bad) return bad;
  if (typeof token !== "number" || !Number.isInteger(token) || !state.legal.includes(token))
    return { ok: false, error: "INVALID_REQUEST" };
  return { ok: true, state: moveToken(state, mark, token, state.die!, false) };
}

function moveToken(state: LudoState, mark: Mark, index: number, die: number, auto: boolean): LudoState {
  const opp = other(mark);
  const from = state.tokens[mark][index];
  const to = from === YARD ? 0 : from + die;

  const mine = state.tokens[mark].slice();
  mine[index] = to;
  const theirs = state.tokens[opp].slice();

  // Capture: only on ring squares that are not safe.
  let captured = 0;
  const abs = absOf(mark, to);
  if (abs !== null && !SAFE_ABS.has(abs)) {
    theirs.forEach((rel, j) => {
      if (absOf(opp, rel) === abs) { theirs[j] = YARD; captured++; }
    });
  }

  const won = mine.every((r) => r === HOME);
  const extra = die === 6 && !won;
  return {
    tokens: { [mark]: mine, [opp]: theirs } as Record<Mark, number[]>,
    phase: "roll",
    die: null,
    legal: [],
    turn: won || extra ? mark : opp,
    winner: won ? mark : null,
    lastEvent: { mark, die, token: index, from, to, captured, auto, noMove: false, extraTurn: extra },
  };
}
