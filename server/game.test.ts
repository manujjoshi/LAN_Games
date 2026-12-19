import { describe, expect, it } from "vitest";
import { WIN_LINES, applyMove, checkWinner, newGame, type GameState } from "./game";
import type { Mark } from "../shared/types";

/** Play a sequence of cells, alternating from X, asserting every move is accepted. */
function play(cells: number[], first: Mark = "X"): GameState {
  let s = newGame(first);
  for (const c of cells) {
    const r = applyMove(s, c, s.turn);
    if (!r.ok) throw new Error(`move ${c} rejected: ${r.error}`);
    s = r.state;
  }
  return s;
}

describe("win detection", () => {
  it("has exactly 8 win lines", () => expect(WIN_LINES).toHaveLength(8));

  for (const line of WIN_LINES) {
    it(`X wins on ${line.join("-")}`, () => {
      const others = [0, 1, 2, 3, 4, 5, 6, 7, 8].filter((i) => !line.includes(i)).slice(0, 2);
      // X, O, X, O, X  -> X completes the line on its 3rd move
      const s = play([line[0], others[0], line[1], others[1], line[2]]);
      expect(s.winner).toBe("X");
      expect(s.winLine).toEqual(line);
    });

    it(`checkWinner finds O on ${line.join("-")}`, () => {
      const board = Array(9).fill(null);
      for (const i of line) board[i] = "O";
      expect(checkWinner(board)).toEqual({ mark: "O", line });
    });
  }

  it("detects O win on a known sequence", () => {
    // X:0,1,5  O:3,4,5? use: X0 O3 X1 O4 X8 O5 -> O wins row 3-4-5
    const s = play([0, 3, 1, 4, 8, 5]);
    expect(s.winner).toBe("O");
    expect(s.winLine).toEqual([3, 4, 5]);
  });

  it("checkWinner returns null on an empty board", () => {
    expect(checkWinner(newGame().board)).toBeNull();
  });
});

describe("draw", () => {
  it("declares a draw on a full board with no winner", () => {
    // X O X / X O O / O X X
    const s = play([0, 1, 2, 4, 3, 5, 7, 6, 8]);
    expect(s.winner).toBe("draw");
    expect(s.winLine).toBeNull();
  });

  it("a win on the 9th move is a win, not a draw", () => {
    // X O X / O X O / O X X -> X wins diagonal 0-4-8 with the final move
    const s = play([0, 1, 2, 3, 4, 5, 7, 6, 8]);
    expect(s.winner).toBe("X");
    expect(s.winLine).toEqual([0, 4, 8]);
  });
});

describe("turn order and invalid moves", () => {
  it("alternates turns", () => {
    let s = newGame();
    expect(s.turn).toBe("X");
    s = play([0]);
    expect(s.turn).toBe("O");
    s = play([0, 1]);
    expect(s.turn).toBe("X");
  });

  it("honours a different first mover", () => {
    const s = newGame("O");
    expect(applyMove(s, 0, "X")).toEqual({ ok: false, error: "NOT_YOUR_TURN" });
    expect(applyMove(s, 0, "O").ok).toBe(true);
  });

  it("rejects moving out of turn", () => {
    expect(applyMove(newGame(), 0, "O")).toEqual({ ok: false, error: "NOT_YOUR_TURN" });
  });

  it("rejects an occupied cell", () => {
    const s = play([4]);
    expect(applyMove(s, 4, "O")).toEqual({ ok: false, error: "CELL_TAKEN" });
  });

  it.each([-1, 9, 1.5, NaN, "3", null, undefined, {}, Infinity])("rejects bad cell %s", (c) => {
    expect(applyMove(newGame(), c, "X")).toEqual({ ok: false, error: "OUT_OF_RANGE" });
  });

  it("rejects moves after the game is over", () => {
    const s = play([0, 3, 1, 4, 2]);
    expect(s.winner).toBe("X");
    expect(applyMove(s, 8, "O")).toEqual({ ok: false, error: "GAME_OVER" });
  });

  it("does not mutate the previous state", () => {
    const s = newGame();
    const snapshot = JSON.stringify(s);
    applyMove(s, 0, "X");
    expect(JSON.stringify(s)).toBe(snapshot);
  });
});
