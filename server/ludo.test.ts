import { describe, expect, it } from "vitest";
import { applyPick, applyRoll, legalTokens, newLudo, type LudoState } from "./ludo";
import { HOME, RING, RING_LEN, SAFE_ABS, START_ABS, YARD, absOf, tokenXY } from "../shared/ludo";

/** Build a state with given token positions; X to roll unless told otherwise. */
const st = (x: number[], o: number[], turn: "X" | "O" = "X"): LudoState => ({ ...newLudo(turn), tokens: { X: x, O: o } });
const roll = (s: LudoState, die: number) => {
  const r = applyRoll(s, s.turn, die);
  if (!r.ok) throw new Error(r.error);
  return r.state;
};
const pick = (s: LudoState, t: number) => {
  const r = applyPick(s, s.turn, t);
  if (!r.ok) throw new Error(r.error);
  return r.state;
};

describe("geometry", () => {
  it("ring has 52 distinct squares, adjacent ones touch (incl. corner diagonals)", () => {
    expect(RING).toHaveLength(RING_LEN);
    expect(new Set(RING.map(([c, r]) => `${c},${r}`)).size).toBe(52);
    for (let i = 0; i < 52; i++) {
      const [a, b] = [RING[i], RING[(i + 1) % 52]];
      expect(Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]))).toBe(1);
    }
  });
  it("starts are opposite and safe; all 8 safe squares are on the ring", () => {
    expect(START_ABS).toEqual({ X: 0, O: 26 });
    expect(SAFE_ABS.has(0) && SAFE_ABS.has(26)).toBe(true);
    expect(SAFE_ABS.size).toBe(8);
  });
  it("rel 50 is the last ring square, just before each home column", () => {
    expect(tokenXY("X", 50, 0)).toEqual([0.5, 7.5]);
    expect(tokenXY("X", 51, 0)).toEqual([1.5, 7.5]);
    expect(tokenXY("O", 50, 0)).toEqual([14.5, 7.5]);
    expect(tokenXY("O", 51, 0)).toEqual([13.5, 7.5]);
  });
});

describe("leaving the yard", () => {
  it("needs a 6", () => {
    expect(legalTokens([YARD, YARD, YARD, YARD], 5)).toEqual([]);
    expect(legalTokens([YARD, YARD, YARD, YARD], 6)).toEqual([0, 1, 2, 3]);
  });
  it("no legal move passes the turn and records it", () => {
    const s = roll(newLudo(), 3);
    expect(s.turn).toBe("O");
    expect(s.lastEvent).toMatchObject({ noMove: true, die: 3, token: null });
  });
  it("a 6 with several tokens waits for a choice, then token enters on the start square", () => {
    let s = roll(newLudo(), 6);
    expect(s.phase).toBe("move");
    expect(s.legal).toEqual([0, 1, 2, 3]);
    expect(s.turn).toBe("X");
    s = pick(s, 2);
    expect(s.tokens.X).toEqual([YARD, YARD, 0, YARD]);
    expect(s.turn).toBe("X"); // 6 -> roll again
    expect(s.phase).toBe("roll");
    expect(s.lastEvent).toMatchObject({ token: 2, from: YARD, to: 0, extraTurn: true, auto: false });
  });
});

describe("moving", () => {
  it("auto-moves when only one token can move; turn passes without a 6", () => {
    const s = roll(st([10, YARD, YARD, YARD], [YARD, YARD, YARD, YARD]), 4);
    expect(s.tokens.X[0]).toBe(14);
    expect(s.turn).toBe("O");
    expect(s.lastEvent).toMatchObject({ auto: true, token: 0, from: 10, to: 14, extraTurn: false });
  });
  it("two movable tokens require a pick", () => {
    const s = roll(st([10, 20, YARD, YARD], [YARD, YARD, YARD, YARD]), 3);
    expect(s.phase).toBe("move");
    expect(s.legal).toEqual([0, 1]);
    expect(pick(s, 1).tokens.X).toEqual([10, 23, YARD, YARD]);
  });
  it("rejects picking an illegal token, out of phase, or out of turn", () => {
    const s = roll(st([10, 20, YARD, YARD], [YARD, YARD, YARD, YARD]), 3);
    expect(applyPick(s, "X", 2)).toEqual({ ok: false, error: "INVALID_REQUEST" });
    expect(applyPick(s, "X", "0" as any)).toEqual({ ok: false, error: "INVALID_REQUEST" });
    expect(applyPick(s, "O", 0)).toEqual({ ok: false, error: "NOT_YOUR_TURN" });
    expect(applyRoll(s, "X", 3)).toEqual({ ok: false, error: "INVALID_REQUEST" }); // must pick first
    expect(applyPick(newLudo(), "X", 0)).toEqual({ ok: false, error: "INVALID_REQUEST" }); // nothing rolled
  });
  it("enters the home column after rel 50", () => {
    const s = roll(st([48, YARD, YARD, YARD], [YARD, YARD, YARD, YARD]), 4);
    expect(s.tokens.X[0]).toBe(52);
  });
  it("needs an exact roll to finish", () => {
    expect(legalTokens([54, YARD, YARD, YARD], 3)).toEqual([]);
    expect(legalTokens([54, YARD, YARD, YARD], 2)).toEqual([0]);
    expect(legalTokens([HOME, 55, YARD, YARD], 1)).toEqual([1]);
  });
});

describe("captures", () => {
  // X abs = rel; O abs = (rel + 26) % 52. X at rel 8... use rel 10 -> abs 10 (not safe)
  it("landing on an opponent sends it back to the yard", () => {
    // O token at abs 10 -> rel 36. X token at rel 7 rolls 3 -> abs 10.
    const s = roll(st([7, YARD, YARD, YARD], [36, YARD, YARD, YARD]), 3);
    expect(s.tokens.X[0]).toBe(10);
    expect(s.tokens.O[0]).toBe(YARD);
    expect(s.lastEvent).toMatchObject({ captured: 1 });
  });
  it("safe squares protect (star at abs 8)", () => {
    // O token at abs 8 -> rel 34; X token rel 5 rolls 3 -> abs 8
    const s = roll(st([5, YARD, YARD, YARD], [34, YARD, YARD, YARD]), 3);
    expect(s.tokens.X[0]).toBe(8);
    expect(s.tokens.O[0]).toBe(34);
    expect(s.lastEvent!.captured).toBe(0);
  });
  it("captures every opponent token stacked on the square", () => {
    const s = roll(st([7, YARD, YARD, YARD], [36, 36, YARD, YARD]), 3);
    expect(s.tokens.O.slice(0, 2)).toEqual([YARD, YARD]);
    expect(s.lastEvent!.captured).toBe(2);
  });
  it("tokens in a home column are never captured", () => {
    expect(absOf("O", 52)).toBeNull();
    const s = roll(st([7, YARD, YARD, YARD], [52, YARD, YARD, YARD]), 3);
    expect(s.tokens.O[0]).toBe(52);
  });
  it("own tokens may share a square without capture", () => {
    const s = roll(st([7, 10, YARD, YARD], [YARD, YARD, YARD, YARD]), 3);
    const r = pick(s, 0);
    expect(r.tokens.X).toEqual([10, 10, YARD, YARD]);
  });
});

describe("turns and winning", () => {
  it("a 6 repeats the turn even when no token can use it", () => {
    const s = roll(st([HOME, HOME, HOME, 55], [YARD, YARD, YARD, YARD]), 6);
    expect(s.turn).toBe("X");
    expect(s.lastEvent).toMatchObject({ noMove: true });
  });
  it("bringing the 4th token home wins and ends the game", () => {
    const s = roll(st([HOME, HOME, HOME, 53], [YARD, YARD, YARD, YARD]), 3);
    expect(s.winner).toBe("X");
    expect(applyRoll(s, "X", 2)).toEqual({ ok: false, error: "GAME_OVER" });
  });
  it("winning with a 6 does not grant another roll", () => {
    const s = roll(st([HOME, HOME, HOME, 50], [YARD, YARD, YARD, YARD]), 6);
    expect(s.winner).toBe("X");
    expect(s.lastEvent!.extraTurn).toBe(false);
  });
  it("rejects out-of-turn rolls and invalid dice; does not mutate input", () => {
    const s = newLudo("O");
    const snap = JSON.stringify(s);
    expect(applyRoll(s, "X", 3)).toEqual({ ok: false, error: "NOT_YOUR_TURN" });
    expect(() => applyRoll(s, "O", 7)).toThrow();
    roll(s, 6);
    expect(JSON.stringify(s)).toBe(snap);
  });
});
