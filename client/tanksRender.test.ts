// @vitest-environment jsdom
// The shot replay applies the same craters as the server, ends cleanly, and drawing never throws.
import { describe, expect, it } from "vitest";
import { SPAWN_X, WEAPON_BY_ID, makeTerrain, simulateShot, type TankView } from "../shared/tanks";
import { applyLive, drawScene, isAnimating, newScene, stepScene, syncScene, type DrawInfo } from "./tanksRender";

const xs = { ...SPAWN_X };
function recorder() {
  const calls: string[] = [];
  const grad = { addColorStop: () => {} };
  const ctx = new Proxy({} as any, {
    get: (_t, k: string) => {
      if (k === "createLinearGradient" || k === "createRadialGradient") return () => grad;
      if (k === "measureText") return () => ({ width: 10 });
      return (..._a: unknown[]) => { calls.push(k); };
    },
    set: () => true,
  });
  return { ctx: ctx as CanvasRenderingContext2D, calls };
}
const info = (o: Partial<DrawInfo> = {}): DrawInfo => ({ me: "X", turn: "X", names: { X: "Me", O: "Them" }, myTurn: true, shots: 0, rounds: 10, over: false, ...o });

function viewAfter(terrain: number[], weapon: string, id = 1, base?: TankView): TankView {
  const { result, terrain: after } = simulateShot(terrain, xs, "X", WEAPON_BY_ID[weapon], 50, 65);
  return {
    x: { ...xs }, angle: { X: 50, O: 125 }, power: { X: 65, O: 50 }, fuel: 80,
    terrain: after, phase: "battle", pool: [], picks: { X: [], O: [] }, pickTurn: "X", picksEach: 10, used: { X: [weapon], O: [] }, shots: id, rounds: 10,
    points: { X: (base?.points.X ?? 0) + result.gain.X, O: (base?.points.O ?? 0) + result.gain.O },
    shot: { ...result, id }, turn: "O",
  };
}
const idle = (terrain: number[]): TankView => ({
  x: { ...xs }, angle: { X: 55, O: 125 }, power: { X: 50, O: 50 }, fuel: 80, terrain, phase: "battle", pool: [], picks: { X: [], O: [] }, pickTurn: "X", picksEach: 10,
  used: { X: [], O: [] }, shots: 0, rounds: 10, points: { X: 0, O: 0 }, shot: null, turn: "X",
});

describe("tank scene", () => {
  it("replays a shot on the old terrain, then lands exactly on the server's terrain", () => {
    const T = makeTerrain(5);
    const sc = newScene();
    syncScene(sc, idle(T), "O", 0);
    expect(sc.terrain).toEqual(T);

    const v = viewAfter(T, "nuke");
    syncScene(sc, v, "O", 1000);
    expect(isAnimating(sc)).toBe(true);
    expect(sc.terrain).toEqual(T); // nothing carved yet
    expect(sc.shown.X).toBe(v.points.X - v.shot!.gain.X);

    let t = 1000, ended = 0;
    while (isAnimating(sc) && t < 30_000) { t += 16; if (stepScene(sc, t)) ended++; }
    expect(ended).toBe(1);
    expect(sc.terrain).toEqual(v.terrain);
    expect(sc.shown).toEqual(v.points);
    expect(sc.angle.X).toBe(50);
  });

  it("does not replay an old shot after reconnecting, and resets for a new match", () => {
    const T = makeTerrain(5);
    const v = viewAfter(T, "missile", 3);
    const sc = newScene();
    syncScene(sc, v, "O", 0);
    expect(isAnimating(sc)).toBe(false); // first view just snaps
    expect(sc.terrain).toEqual(v.terrain);
    syncScene(sc, v, "O", 10); // the same shot again: still no replay
    expect(isAnimating(sc)).toBe(false);
    syncScene(sc, idle(makeTerrain(9)), "O", 20); // rematch
    expect(sc.terrain).toEqual(makeTerrain(9));
    expect(sc.seen).toBe(0);
  });

  it("keeps the local player's own aim when other snapshots arrive, but follows the opponent's", () => {
    const sc = newScene();
    syncScene(sc, idle(makeTerrain(1)), "X", 0);
    sc.angle.X = 77; sc.power.X = 33;
    syncScene(sc, { ...idle(makeTerrain(1)), angle: { X: 55, O: 100 }, power: { X: 50, O: 90 } }, "X", 5);
    expect([sc.angle.X, sc.power.X]).toEqual([77, 33]);
    expect([sc.angle.O, sc.power.O]).toEqual([100, 90]);
    applyLive(sc, { x: { X: 120, O: 770 }, angle: { X: 1, O: 111 }, power: { X: 1, O: 22 }, fuel: 40 }, "X");
    expect([sc.angle.X, sc.angle.O, sc.power.O, sc.x.X]).toEqual([77, 111, 22, 120]);
  });

  it("a second shot arriving mid-replay finishes the first", () => {
    const T = makeTerrain(5);
    const sc = newScene();
    syncScene(sc, idle(T), "O", 0);
    const v1 = viewAfter(T, "nuke", 1);
    syncScene(sc, v1, "O", 100);
    syncScene(sc, viewAfter(v1.terrain, "missile", 2, v1), "O", 200);
    expect(sc.seen).toBe(2);
    expect(isAnimating(sc)).toBe(true);
  });

  it.each(["idle", "mid-shot", "mirv", "roller"])("draws %s without throwing", (kind) => {
    const T = makeTerrain(5);
    const sc = newScene();
    syncScene(sc, idle(T), "X", 0);
    if (kind !== "idle") syncScene(sc, viewAfter(T, kind === "mid-shot" ? "nuke" : kind, 1), "X", 100);
    const { ctx, calls } = recorder();
    for (let t = 100; t < 4000; t += 250) { stepScene(sc, t); drawScene(ctx, sc, info({ myTurn: !isAnimating(sc) }), t); }
    drawScene(ctx, sc, info({ over: true, turn: "O" }), 5000);
    expect(calls.length).toBeGreaterThan(100);
  });
});
