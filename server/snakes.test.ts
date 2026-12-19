import { describe, expect, it } from "vitest";
import { applyRoll, newSnl, type SnlState } from "./snakes";
import { LADDERS, SNAKES, squareToGrid } from "../shared/snakes";

const at = (x: number, o: number, turn: "X" | "O" = "X"): SnlState => ({ ...newSnl(turn), pos: { X: x, O: o } });
const roll = (s: SnlState, die: number) => {
  const r = applyRoll(s, s.turn, die);
  if (!r.ok) throw new Error(r.error);
  return r.state;
};

describe("board layout", () => {
  it("has no chained or overlapping jumps", () => {
    const starts = [...Object.keys(SNAKES), ...Object.keys(LADDERS)].map(Number);
    expect(new Set(starts).size).toBe(starts.length);
    for (const end of [...Object.values(SNAKES), ...Object.values(LADDERS)]) expect(starts).not.toContain(end);
  });
  it("snakes go down, ladders go up, all within 1-100", () => {
    for (const [h, t] of Object.entries(SNAKES)) expect(t).toBeLessThan(+h);
    for (const [b, t] of Object.entries(LADDERS)) expect(t).toBeGreaterThan(+b);
    for (const n of [...Object.keys(SNAKES), ...Object.keys(LADDERS), ...Object.values(SNAKES), ...Object.values(LADDERS)])
      expect(+n).toBeGreaterThanOrEqual(1), expect(+n).toBeLessThanOrEqual(100);
  });
  it("squareToGrid zig-zags from the bottom-left", () => {
    expect(squareToGrid(1)).toEqual({ row: 0, col: 0 });
    expect(squareToGrid(10)).toEqual({ row: 0, col: 9 });
    expect(squareToGrid(11)).toEqual({ row: 1, col: 9 });
    expect(squareToGrid(20)).toEqual({ row: 1, col: 0 });
    expect(squareToGrid(100)).toEqual({ row: 9, col: 0 });
  });
});

describe("rolling", () => {
  it("moves by the die and passes the turn", () => {
    const s = roll(newSnl(), 3);
    expect(s.pos).toEqual({ X: 3, O: 0 });
    expect(s.turn).toBe("O");
    expect(s.lastRoll).toMatchObject({ mark: "X", die: 3, from: 0, to: 3, jump: null });
  });

  it("climbs a ladder", () => {
    const s = roll(at(2, 0), 2); // 4 -> 14
    expect(s.pos.X).toBe(14);
    expect(s.lastRoll).toMatchObject({ landed: 4, to: 14, jump: "ladder" });
  });

  it("slides down a snake", () => {
    const s = roll(at(14, 0), 2); // 16 -> 6
    expect(s.pos.X).toBe(6);
    expect(s.lastRoll).toMatchObject({ landed: 16, to: 6, jump: "snake" });
  });

  it("starting square 1 is a ladder", () => {
    expect(roll(newSnl(), 1).pos.X).toBe(38);
  });

  it("needs an exact roll: overshoot stays put but the turn passes", () => {
    const s = roll(at(97, 0), 4);
    expect(s.pos.X).toBe(97);
    expect(s.turn).toBe("O");
    expect(s.winner).toBeNull();
    expect(s.lastRoll?.overshoot).toBe(true);
  });

  it("wins by landing exactly on 100", () => {
    const s = roll(at(97, 0), 3);
    expect(s.pos.X).toBe(100);
    expect(s.winner).toBe("X");
  });

  it("wins by the 80 -> 100 ladder", () => {
    const s = roll(at(77, 0), 3);
    expect(s.winner).toBe("X");
  });

  it("rejects out-of-turn rolls and rolls after the game", () => {
    expect(applyRoll(newSnl(), "O", 3)).toEqual({ ok: false, error: "NOT_YOUR_TURN" });
    const won = roll(at(97, 0), 3);
    expect(applyRoll(won, "O", 3)).toEqual({ ok: false, error: "GAME_OVER" });
  });

  it("honours the first mover and does not mutate its input", () => {
    const s = newSnl("O");
    const snap = JSON.stringify(s);
    expect(applyRoll(s, "X", 2)).toMatchObject({ ok: false });
    roll(s, 2);
    expect(JSON.stringify(s)).toBe(snap);
  });

  it("rejects invalid dice values", () => {
    expect(() => applyRoll(newSnl(), "X", 7)).toThrow();
    expect(() => applyRoll(newSnl(), "X", 0)).toThrow();
  });
});
