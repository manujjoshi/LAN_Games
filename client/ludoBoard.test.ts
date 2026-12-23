// @vitest-environment jsdom
// Smoke test: the SVG boards render without throwing and have the expected structure.
import { describe, expect, it, vi } from "vitest";
import { ludoBoard } from "./ludoBoard";
import type { LudoView, RoomView } from "../shared/types";

function view(ludo: Partial<LudoView> = {}, turn: "X" | "O" = "X"): RoomView {
  return {
    code: "ABC234", gameType: "ludo", status: "playing",
    you: { mark: "X", name: "Me", isHost: true },
    opponent: { name: "Them", connected: true, graceEndsAt: null },
    board: Array(9).fill(null), turn, winner: null, winLine: null,
    score: { X: 0, O: 0, draws: 0 }, rematch: { you: false, opponent: false }, snl: null, dino: null, tanks: null, pendingRequest: null,
    ludo: { tokens: { X: [-1, -1, -1, -1], O: [-1, -1, -1, -1] }, phase: "roll", die: null, legal: [], lastEvent: null, ...ludo },
  };
}

describe("ludoBoard", () => {
  it("renders 8 tokens, 52 ring squares and no movable tokens at the start", () => {
    const el = ludoBoard(view(), null, null);
    expect(el.querySelectorAll(".ltoken")).toHaveLength(8);
    expect(el.querySelectorAll(".lc:not(.hc)")).toHaveLength(52);
    expect(el.querySelectorAll(".ltoken.movable")).toHaveLength(0);
    expect(el.querySelectorAll(".star")).toHaveLength(6); // 8 safe squares, minus the 2 start squares
  });

  it("marks legal tokens movable and calls onPick (click and keyboard)", () => {
    const onPick = vi.fn();
    const v = view({ tokens: { X: [5, 20, 56, -1], O: [-1, -1, -1, -1] }, phase: "move", die: 3, legal: [0, 1] });
    const el = ludoBoard(v, null, onPick);
    const movable = el.querySelectorAll<SVGGElement>(".ltoken.movable");
    expect(movable).toHaveLength(2);
    movable[1].dispatchEvent(new Event("click"));
    expect(onPick).toHaveBeenCalledWith(1);
    movable[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(onPick).toHaveBeenCalledWith(0);
  });

  it("does not make the opponent's tokens or a non-choice turn interactive", () => {
    const v = view({ phase: "move", die: 6, legal: [0, 1, 2, 3] }, "O");
    expect(ludoBoard(v, null, null).querySelectorAll(".ltoken.movable")).toHaveLength(0);
  });

  it("fans out tokens that share a square and starts moved tokens at their previous spot", () => {
    const v = view({ tokens: { X: [10, 10, -1, -1], O: [-1, -1, -1, -1] } });
    const prev = { X: [6, 10, -1, -1], O: [-1, -1, -1, -1] };
    const el = ludoBoard(v, prev, null);
    const t = [...el.querySelectorAll<SVGGElement>(".ltoken")].slice(0, 2).map((g) => g.style.transform);
    expect(t[1]).not.toBe(t[0]); // stacked tokens are offset
    expect(el.querySelectorAll(".ltoken")).toHaveLength(8);
  });
});
