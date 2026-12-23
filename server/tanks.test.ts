import { describe, expect, it } from "vitest";
import {
  FLOOR, ROUNDS, SPAWN_X, W, WEAPONS, WEAPON_BY_ID, applyBlast, groundAt, makeTerrain, simulateShot,
} from "../shared/tanks";
import { aim, fire, move, newTanks, pick, type TankState } from "./tanks";

const flat = (y = 350) => Array<number>(W).fill(y);
const xs = { ...SPAWN_X };

describe("terrain", () => {
  it("is deterministic per seed, in range, and flat under both tanks", () => {
    const a = makeTerrain(5), b = makeTerrain(5), c = makeTerrain(6);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(a).toHaveLength(W);
    for (const y of a) { expect(y).toBeGreaterThanOrEqual(30); expect(y).toBeLessThan(FLOOR); }
    for (const m of ["X", "O"] as const) {
      const cx = SPAWN_X[m];
      for (let x = cx - 25; x <= cx + 25; x++) expect(a[x]).toBe(a[cx]);
    }
  });

  it("blasts carve a crater, dirt builds a mound, bedrock holds", () => {
    const T = flat();
    applyBlast(T, { x: 400, y: 350, r: 40, kind: "blast" });
    expect(T[400]).toBe(390);
    expect(T[300]).toBe(350);
    const D = flat();
    applyBlast(D, { x: 400, y: 350, r: 40, kind: "dirt" });
    expect(D[400]).toBeLessThan(350);
    const deep = flat(500);
    applyBlast(deep, { x: 400, y: 500, r: 90, kind: "blast" });
    for (const y of deep) expect(y).toBeLessThanOrEqual(FLOOR);
  });
});

describe("simulateShot", () => {
  it("a missile lands where physics says and craters the ground", () => {
    const T = flat();
    const { result, terrain } = simulateShot(T, xs, "X", WEAPON_BY_ID.missile, 45, 60);
    expect(result.blasts).toHaveLength(1);
    const b = result.blasts[0];
    expect(b.x).toBeGreaterThan(xs.X + 200);
    expect(b.x).toBeLessThan(xs.O);
    expect(terrain.some((y, i) => y > T[i])).toBe(true);
    expect(T.every((y) => y === 350)).toBe(true); // input untouched
    expect(result.duration).toBeGreaterThan(0.5);
    expect(result.paths[0].pts.length).toBeGreaterThan(10);
  });

  it("is deterministic", () => {
    const T = makeTerrain(3);
    const a = simulateShot(T, xs, "X", WEAPON_BY_ID.mirv, 50, 70);
    const b = simulateShot(T, xs, "X", WEAPON_BY_ID.mirv, 50, 70);
    expect(a).toEqual(b);
  });

  it("a direct hit scores for the shooter, a self hit gifts the rival", () => {
    const T = flat();
    // aim straight at O's tank: try powers until it lands on the tank
    let best = 0;
    for (let p = 30; p <= 100; p++) {
      const r = simulateShot(T, xs, "X", WEAPON_BY_ID.nuke, 45, p).result;
      best = Math.max(best, r.gain.X);
    }
    expect(best).toBeGreaterThan(50);
    const up = simulateShot(T, xs, "X", WEAPON_BY_ID.nuke, 90, 30).result; // straight up, comes back down on itself
    expect(up.gain.O).toBeGreaterThan(0);
    expect(up.gain.X).toBe(0);
  });

  it("every weapon finishes, stays on the map, and never awards negative points", () => {
    const T = makeTerrain(11);
    for (const w of WEAPONS) {
      for (const [a, p] of [[40, 50], [60, 80], [120, 60], [85, 100], [10, 40]]) {
        const { result, terrain } = simulateShot(T, xs, "X", w, a, p);
        expect(result.duration, `${w.id} ${a}/${p}`).toBeLessThan(17);
        expect(result.gain.X).toBeGreaterThanOrEqual(0);
        expect(result.gain.O).toBeGreaterThanOrEqual(0);
        for (const y of terrain) expect(y).toBeLessThanOrEqual(FLOOR);
      }
    }
  });

  it("weapon behaviours: fan, mirv, leap, roller, digger, dirt", () => {
    const T = flat();
    const run = (id: string, a = 45, p = 60) => simulateShot(T, xs, "X", WEAPON_BY_ID[id], a, p);
    expect(run("triple_shot").result.paths).toHaveLength(3);
    expect(run("firecracker").result.paths).toHaveLength(4);
    const mirv = run("mirv").result;
    expect(mirv.paths).toHaveLength(1 + 3);
    expect(mirv.blasts).toHaveLength(3);
    expect(run("cluster_bomb").result.blasts).toHaveLength(5);
    expect(run("leap_frog").result.blasts).toHaveLength(3);
    const roller = run("roller", 30, 50).result;
    expect(roller.paths[0].roll).toBe(true);
    expect(roller.blasts).toHaveLength(1);
    expect(run("tunneler").result.blasts).toHaveLength(8);
    expect(run("bunker_buster").result.blasts).toHaveLength(4);
    const dirt = run("dirt_slinger");
    expect(dirt.result.blasts[0].kind).toBe("dirt");
    expect(dirt.result.gain).toEqual({ X: 0, O: 0 });
    expect(dirt.terrain.some((y) => y < 350)).toBe(true);
  });

  it("a shot that leaves the map does nothing", () => {
    const { result } = simulateShot(flat(), xs, "X", WEAPON_BY_ID.nuke, 135, 100); // up and away to the left
    expect(result.blasts).toHaveLength(0);
  });
});

function drafted(first: "X" | "O" = "X"): TankState {
  let s = newTanks(42, first);
  const ids = WEAPONS.map((w) => w.id);
  for (let i = 0; s.phase === "draft"; i++) {
    const r = pick(s, s.pickTurn, ids[i]);
    if (!r.ok) throw new Error(r.message);
    s = r.state;
  }
  return s;
}

describe("weapon draft", () => {
  it("starts in the draft; the second shooter picks first and picks alternate", () => {
    let s = newTanks(1, "X");
    expect(s.phase).toBe("draft");
    expect(s.pickTurn).toBe("O");
    expect(pick(s, "X", "missile")).toMatchObject({ ok: false, error: "NOT_YOUR_TURN" });
    const r = pick(s, "O", "missile");
    if (!r.ok) throw new Error("pick");
    s = r.state;
    expect(s.picks.O).toEqual(["missile"]);
    expect(s.pickTurn).toBe("X");
  });

  it("weapons are exclusive and must exist", () => {
    let s = newTanks(1, "X");
    const r = pick(s, "O", "nuke");
    if (!r.ok) throw new Error("pick");
    s = r.state;
    expect(pick(s, "X", "nuke")).toMatchObject({ ok: false, error: "INVALID_REQUEST" });
    expect(pick(s, "X", "nope")).toMatchObject({ ok: false, error: "INVALID_REQUEST" });
    expect(pick(s, "X", 5)).toMatchObject({ ok: false });
  });

  it("random deals ALL remaining weapons to both players at once and starts the battle", () => {
    const r = pick(newTanks(1, "X"), "O", "random");
    if (!r.ok) throw new Error(r.message);
    expect(r.state.phase).toBe("battle");
    expect(r.state.picks.X).toHaveLength(ROUNDS);
    expect(r.state.picks.O).toHaveLength(ROUNDS);
    expect(new Set([...r.state.picks.X, ...r.state.picks.O]).size).toBe(ROUNDS * 2);
    expect(r.state.turn).toBe("X");
  });

  it("random after some manual picks keeps them and fills only the rest", () => {
    let s = newTanks(1, "X");
    for (const [m, id] of [["O", "nuke"], ["X", "missile"], ["O", "roller"]] as const) {
      const r = pick(s, m, id);
      if (!r.ok) throw new Error(r.message);
      s = r.state;
    }
    const r = pick(s, "X", "random", () => 0.3);
    if (!r.ok) throw new Error(r.message);
    expect(r.state.picks.O.slice(0, 2)).toEqual(["nuke", "roller"]);
    expect(r.state.picks.X[0]).toBe("missile");
    expect(r.state.picks.X).toHaveLength(ROUNDS);
    expect(r.state.picks.O).toHaveLength(ROUNDS);
    expect(new Set([...r.state.picks.X, ...r.state.picks.O]).size).toBe(ROUNDS * 2);
  });

  it("random is not the same every time", () => {
    const a = pick(newTanks(1, "X"), "O", "random", () => 0.1);
    const b = pick(newTanks(1, "X"), "O", "random", () => 0.9);
    if (!a.ok || !b.ok) throw new Error("x");
    expect(a.state.picks.X).not.toEqual(b.state.picks.X);
  });

  it("ends after 10 each: battle starts with the first mover, nobody can fire early or draft more", () => {
    const early = newTanks(3, "O");
    expect(fire(early, "O", { weapon: "nuke", angle: 50, power: 50 }, 0)).toMatchObject({ ok: false, error: "INVALID_REQUEST" });
    expect(move(early, "O", 1, 0)).toBe(false);
    expect(aim(early, "O", 50, 50, 0)).toBe(false);
    const s = drafted("O");
    expect(s.phase).toBe("battle");
    expect(s.picks.X).toHaveLength(ROUNDS);
    expect(s.picks.O).toHaveLength(ROUNDS);
    expect(new Set([...s.picks.X, ...s.picks.O]).size).toBe(ROUNDS * 2);
    expect(s.turn).toBe("O");
    expect(pick(s, "X", "random")).toMatchObject({ ok: false });
  });

  it("the shop is big enough for both players", () => {
    expect(WEAPONS.length).toBeGreaterThanOrEqual(ROUNDS * 2 + 4);
  });
});

describe("tank rules", () => {
  const start = () => drafted("X");
  const weapon = (s: TankState, i = 0) => s.picks[s.turn][i];

  it("only the player on turn may fire, with an unused weapon from the hand", () => {
    const s = start();
    expect(fire(s, "O", { weapon: s.picks.O[0], angle: 120, power: 50 }, 0)).toMatchObject({ ok: false, error: "NOT_YOUR_TURN" });
    expect(fire(s, "X", { weapon: s.picks.O[0] /* the rival's weapon */, angle: 50, power: 50 }, 0)).toMatchObject({ ok: false, error: "INVALID_REQUEST" });
    expect(fire(s, "X", { weapon: weapon(s), angle: NaN, power: 50 }, 0)).toMatchObject({ ok: false });
    const ok = fire(s, "X", { weapon: weapon(s), angle: 50, power: 50 }, 1000);
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.state.turn).toBe("O");
    expect(ok.state.used.X).toEqual([weapon(s)]);
    expect(ok.state.shot?.id).toBe(1);
    // the replay must finish before anyone acts again
    expect(fire(ok.state, "O", { weapon: s.picks.O[0], angle: 120, power: 50 }, 1001)).toMatchObject({ ok: false, error: "INVALID_REQUEST" });
    expect(fire(ok.state, "O", { weapon: s.picks.O[0], angle: 120, power: 50 }, ok.state.busyUntil)).toMatchObject({ ok: true });
  });

  it("a weapon can be used only once", () => {
    let s = start();
    const w = s.picks.X[0];
    const a = fire(s, "X", { weapon: w, angle: 50, power: 50 }, 0);
    if (!a.ok) throw new Error("x");
    s = a.state;
    const b = fire(s, "O", { weapon: s.picks.O[0], angle: 120, power: 50 }, 1e9);
    if (!b.ok) throw new Error("o");
    expect(fire(b.state, "X", { weapon: w, angle: 50, power: 50 }, 2e9)).toMatchObject({ ok: false });
  });

  it("clamps angle and power", () => {
    const s = start();
    const r = fire(s, "X", { weapon: weapon(s), angle: 999, power: -5 }, 0);
    if (!r.ok) throw new Error("fail");
    expect(r.state.angle.X).toBe(180);
    expect(r.state.power.X).toBe(5);
  });

  it("plays ten shots each, then declares the points leader the winner", () => {
    let s = start();
    let now = 0;
    for (let i = 0; i < ROUNDS * 2; i++) {
      const mark = i % 2 === 0 ? "X" : "O";
      expect(s.winner).toBeNull();
      const w = s.picks[mark].find((id) => !s.used[mark].includes(id))!;
      const r = fire(s, mark, { weapon: w, angle: mark === "X" ? 55 : 125, power: 40 + i * 3 }, now);
      if (!r.ok) throw new Error(r.message);
      s = r.state;
      now = s.busyUntil;
    }
    expect(s.shots).toBe(20);
    expect(s.winner).not.toBeNull();
    const exp = s.points.X === s.points.O ? "draw" : s.points.X > s.points.O ? "X" : "O";
    expect(s.winner).toBe(exp);
    expect(fire(s, "X", { weapon: s.picks.X[0], angle: 50, power: 50 }, now)).toMatchObject({ ok: false, error: "GAME_OVER" });
  });

  it("driving uses fuel, respects slopes, edges and the other tank", () => {
    const s = start();
    s.terrain = flat();
    expect(move(s, "O", 1, 0)).toBe(false); // not your turn
    expect(move(s, "X", 2, 0)).toBe(false);
    let steps = 0;
    while (move(s, "X", 1, 0)) steps++;
    expect(steps).toBe(20); // 80 px of fuel / 4 px
    expect(s.x.X).toBe(SPAWN_X.X + 80);
    s.fuel = 80;
    s.x.X = 14;
    expect(move(s, "X", -1, 0)).toBe(false); // edge
    s.x.X = s.x.O - 40;
    expect(move(s, "X", 1, 0)).toBe(false); // too close
    s.x.X = 200;
    s.terrain[204] = 300; // a 50px wall
    expect(move(s, "X", 1, 0)).toBe(false);
  });

  it("aiming is limited to the player on turn", () => {
    const s = start();
    expect(aim(s, "O", 100, 60, 0)).toBe(false);
    expect(aim(s, "X", 80.4, 61, 0)).toBe(true);
    expect(s.angle.X).toBe(80);
    expect(groundAt(s.terrain, s.x.X)).toBeGreaterThan(0);
  });
});
