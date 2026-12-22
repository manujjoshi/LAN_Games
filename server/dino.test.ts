import { describe, expect, it } from "vitest";
import { dinoView, newDino, pressJump, setDuck, stepDino, useItem, type DinoState } from "./dino";
import {
  AIR_BOX, BASE_SPEED, BOOST_MULT, COUNTDOWN, GHOST_TIME, LENGTH, MUD_MULT, STUN_TIME, generateCourse, type Box, type Obstacle,
} from "../shared/dino";

/** A running game on a hand-made course. */
function game(course: Obstacle[] = [], boxes: Box[] = []): DinoState {
  const s = newDino(1);
  s.course = course;
  s.boxes = boxes;
  s.phase = "running";
  s.countdown = 0;
  return s;
}
const cactus = (x: number, h = 40, w = 18): Obstacle => ({ kind: "cactus", x, w, h, bottom: 0 });
const bird = (x: number, bottom: number): Obstacle => ({ kind: "bird", x, w: 46, h: 30, bottom });
const pit = (x: number, w = 90): Obstacle => ({ kind: "pit", x, w, h: 0, bottom: 0 });
const beam = (x: number, w = 150): Obstacle => ({ kind: "beam", x, w, h: 55, bottom: 40 });
const mud = (x: number, w = 220): Obstacle => ({ kind: "mud", x, w, h: 0, bottom: 0 });
const box = (x: number, bottom: number, item: Box["item"] = "turbo"): Box => ({ x, bottom, item });
/** Run for `secs`, pressing jump the first time the dino is within `lead` units of x. */
function runJumpingAt(s: DinoState, at: number, secs: number, who: "X" | "O" = "X") {
  let jumped = false;
  for (let i = 0; i < secs * 60; i++) {
    if (!jumped && s.players[who].x > at) { pressJump(s, who); jumped = true; }
    stepDino(s, 1 / 60);
  }
}

describe("course", () => {
  it("is deterministic per seed and differs between seeds", () => {
    expect(generateCourse(42)).toEqual(generateCourse(42));
    expect(generateCourse(42)).not.toEqual(generateCourse(43));
  });
  it("is sorted, starts after a run-up, reaches the finish, and has every hurdle type", () => {
    for (const seed of [7, 8, 9, 123, 5555]) {
      const { obstacles: c } = generateCourse(seed);
      expect(c[0].x).toBeGreaterThanOrEqual(1400);
      for (let i = 1; i < c.length; i++) expect(c[i].x).toBeGreaterThan(c[i - 1].x);
      expect(c[c.length - 1].x).toBeGreaterThan(LENGTH - 1500);
    }
    for (const seed of [7, 8, 9, 123, 5555, 2024, 31337]) {
      const kinds = new Set(generateCourse(seed).obstacles.map((o) => o.kind));
      for (const k of ["cactus", "bird", "pit", "beam", "mud"]) expect(kinds.has(k as any), `seed ${seed} has ${k}`).toBe(true);
    }
  });
  it("never repeats one hurdle type more than a few times in a row (bag shuffle)", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const late = generateCourse(seed).obstacles.filter((o) => o.x > 3500);
      let run = 1, worst = 1;
      for (let i = 1; i < late.length; i++) { run = late[i].kind === late[i - 1].kind ? run + 1 : 1; worst = Math.max(worst, run); }
      // cactus groups are several cactus *obstacles* in a row, so allow those; other kinds stay varied
      const nonCactus = late.filter((o) => o.kind !== "cactus");
      for (const k of ["bird", "pit", "beam", "mud"]) expect(nonCactus.filter((o) => o.kind === k).length).toBeGreaterThan(0);
      expect(worst).toBeLessThan(12);
    }
  });
  it("eases the player in: only cacti before 2500, no birds/beams before 3500", () => {
    const { obstacles: c } = generateCourse(11);
    expect(c.filter((o) => o.x < 2500).every((o) => o.kind === "cactus")).toBe(true);
    expect(c.filter((o) => o.x < 3500).every((o) => o.kind !== "bird" && o.kind !== "beam")).toBe(true);
  });
  it("has item boxes of both kinds, at ground and jump height, never inside an obstacle", () => {
    const { obstacles, boxes } = generateCourse(7);
    expect(boxes.length).toBeGreaterThan(8);
    expect(new Set(boxes.map((b) => b.item))).toEqual(new Set(["turbo", "sabotage"]));
    expect(new Set(boxes.map((b) => b.bottom))).toEqual(new Set([0, AIR_BOX]));
    for (const b of boxes) expect(obstacles.some((o) => b.x + 32 > o.x - 60 && b.x < o.x + o.w + 60)).toBe(false);
  });
});

describe("countdown", () => {
  it("counts down then starts running; nobody moves before the start", () => {
    const s = newDino(1);
    stepDino(s, COUNTDOWN - 0.5);
    expect(s.phase).toBe("countdown");
    expect(s.players.X.x).toBe(0);
    stepDino(s, 0.6);
    expect(s.phase).toBe("running");
    stepDino(s, 0.5);
    expect(s.players.X.x).toBeGreaterThan(100);
  });
  it("items can't be used during the countdown", () => {
    const s = newDino(1);
    s.players.X.item = "turbo";
    expect(useItem(s, "X")).toBe(false);
    expect(s.players.X.item).toBe("turbo");
  });
});

describe("physics", () => {
  it("jump reaches ~133 high and lands again", () => {
    const s = game();
    pressJump(s, "X");
    let peak = 0;
    for (let i = 0; i < 90; i++) { stepDino(s, 1 / 60); peak = Math.max(peak, s.players.X.y); }
    expect(peak).toBeGreaterThan(120);
    expect(peak).toBeLessThan(140);
    expect(s.players.X.y).toBe(0);
  });
  it("cannot double-jump in the air", () => {
    const s = game();
    pressJump(s, "X");
    stepDino(s, 0.2);
    pressJump(s, "X");
    stepDino(s, 0.05);
    expect(s.players.X.vy).toBeLessThan(300);
    expect(s.players.X.y).toBeGreaterThan(0);
  });
  it("a slightly early jump press is buffered and fires on landing", () => {
    const s = game();
    pressJump(s, "X");
    stepDino(s, 0.64);
    pressJump(s, "X");
    stepDino(s, 0.2);
    expect(s.players.X.y).toBeGreaterThan(0);
  });
  it("ducking in the air makes you fall faster", () => {
    const a = game(), b = game();
    for (const s of [a, b]) { pressJump(s, "X"); stepDino(s, 0.3); }
    setDuck(b, "X", true);
    stepDino(a, 0.15); stepDino(b, 0.15);
    expect(b.players.X.y).toBeLessThan(a.players.X.y);
  });
  it("speed ramps up with clean running but stays capped", () => {
    const s = game();
    stepDino(s, 5);
    expect(s.players.X.speed).toBeGreaterThan(BASE_SPEED + 40);
    stepDino(s, 60);
    expect(s.players.X.speed).toBe(650);
  });
  it("players are independent", () => {
    const s = game();
    pressJump(s, "X");
    stepDino(s, 0.2);
    expect(s.players.X.y).toBeGreaterThan(0);
    expect(s.players.O.y).toBe(0);
  });
});

describe("obstacles", () => {
  it("running into a cactus is a stumble: freeze, lose speed, flash invulnerable", () => {
    const s = game([cactus(300)]);
    stepDino(s, 1.0);
    const p = s.players.X;
    expect(p.hits).toBe(1);
    expect(p.speed).toBe(BASE_SPEED);
    const xAtHit = p.x;
    stepDino(s, 0.3);
    expect(p.x).toBe(xAtHit);
    stepDino(s, STUN_TIME + 0.1);
    expect(p.x).toBeGreaterThan(xAtHit);
    expect(p.ghost).toBeGreaterThan(0);
    expect(p.hits).toBe(1);
    expect(GHOST_TIME).toBeGreaterThan(0);
  });
  it("is hittable again after the invulnerability ends", () => {
    const s = game([cactus(300), cactus(1200)]);
    stepDino(s, 6);
    expect(s.players.X.hits).toBe(2);
  });
  it("a well-timed jump clears a cactus", () => {
    const s = game([cactus(400, 50)]);
    runJumpingAt(s, 240, 4);
    expect(s.players.X.hits).toBe(0);
    expect(s.players.X.x).toBeGreaterThan(450);
  });
  it("tall wall needs a real jump but is clearable", () => {
    const s = game([cactus(400, 84, 20)]);
    runJumpingAt(s, 250, 3);
    expect(s.players.X.hits).toBe(0);
  });
  it("mid bird: duck passes, standing hits", () => {
    const d = game([bird(400, 40)]); setDuck(d, "X", true); stepDino(d, 1.5);
    expect(d.players.X.hits).toBe(0);
    const st = game([bird(400, 40)]); stepDino(st, 1.5);
    expect(st.players.X.hits).toBe(1);
  });
  it("high bird can be run under; low bird cannot be ducked", () => {
    const high = game([bird(400, 85)]); stepDino(high, 1.5);
    expect(high.players.X.hits).toBe(0);
    const low = game([bird(400, 15)]); setDuck(low, "X", true); stepDino(low, 1.5);
    expect(low.players.X.hits).toBe(1);
  });
  it("big time steps cannot tunnel through a thin obstacle", () => {
    const s = game([cactus(500, 40, 14)]);
    for (let i = 0; i < 18; i++) stepDino(s, 0.1);
    expect(s.players.X.hits).toBe(1);
  });
});

describe("new hurdles", () => {
  it("pit: running into it is a stumble; a jump across is safe", () => {
    const fall = game([pit(400)]);
    stepDino(fall, 2);
    expect(fall.players.X.hits).toBe(1);
    const jump = game([pit(400)]);
    runJumpingAt(jump, 330, 3); // takeoff window for a 130-wide pit at low speed is ~x 285-375
    expect(jump.players.X.hits).toBe(0);
    expect(jump.players.X.x).toBeGreaterThan(560);
    const early = game([pit(400)]);
    runJumpingAt(early, 200, 3); // jumping far too early lands in the pit
    expect(early.players.X.hits).toBe(1);
  });
  it("pit: ducking doesn't help", () => {
    const s = game([pit(400)]);
    setDuck(s, "X", true);
    stepDino(s, 2);
    expect(s.players.X.hits).toBe(1);
  });
  it("beam: duck under it; running upright or jumping into it crashes", () => {
    const d = game([beam(400)]); setDuck(d, "X", true); stepDino(d, 2.5);
    expect(d.players.X.hits).toBe(0);
    expect(d.players.X.x).toBeGreaterThan(560);
    const stand = game([beam(400)]); stepDino(stand, 2.5);
    expect(stand.players.X.hits).toBe(1);
    const jump = game([beam(400)]); runJumpingAt(jump, 300, 2.5);
    expect(jump.players.X.hits).toBe(1);
  });
  it("mud halves your speed on the ground but doesn't crash; jumping across keeps your speed", () => {
    const run = game([mud(300, 300)]);
    stepDino(run, 0.1);
    const clean = game();
    stepDino(clean, 0.1);
    // advance both into the mud zone
    for (let i = 0; i < 30; i++) { stepDino(run, 0.05); stepDino(clean, 0.05); }
    expect(run.players.X.hits).toBe(0);
    expect(run.players.X.x).toBeLessThan(clean.players.X.x - 30);
    expect(run.players.X.vx).toBeCloseTo(run.players.X.speed * MUD_MULT, 0);

    const air = game([mud(300, 150)]);
    runJumpingAt(air, 270, 0.55);
    const cleanAir = game();
    runJumpingAt(cleanAir, 270, 0.55);
    expect(air.players.X.x).toBeGreaterThan(cleanAir.players.X.x - 5); // no slow-down while airborne
  });
});

describe("forgiving pickups and pits (regression: boxes felt impossible to take, pits too big)", () => {
  it("an air box is grabbed by a jump launched anywhere in a wide range, at low AND high speed", () => {
    for (const speed of [320, 450, 650]) {
      const works: number[] = [];
      for (let launch = 100; launch <= 520; launch += 10) {
        const s = game([], [box(600, AIR_BOX)]);
        s.players.X.speed = speed;
        runJumpingAt(s, launch, 3);
        if (s.players.X.item) works.push(launch);
      }
      const windowMs = (works.length * 10 / speed) * 1000;
      expect(windowMs, `speed ${speed}: ${works[0]}..${works.at(-1)}`).toBeGreaterThan(250); // >= a quarter second of timing slack
    }
  });
  it("pits are narrow (70-105) and have a wide safe takeoff window at every speed", () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) for (const o of generateCourse(seed).obstacles.filter((o) => o.kind === "pit")) {
      expect(o.w).toBeGreaterThanOrEqual(70);
      expect(o.w).toBeLessThanOrEqual(105);
    }
    for (const speed of [320, 450, 650]) {
      const safe: number[] = [];
      for (let launch = 100; launch <= 480; launch += 10) {
        const s = game([pit(500, 105)]); // the widest pit that can be generated
        s.players.X.speed = speed;
        runJumpingAt(s, launch, 3);
        if (s.players.X.hits === 0) safe.push(launch);
      }
      expect((safe.length * 10 / speed) * 1000, `speed ${speed}`).toBeGreaterThan(300);
    }
  });
  it("you only fall when clearly over the gap, not when the dino merely touches the edge", () => {
    const edge = game([pit(400, 70)]);
    edge.players.X.x = 380; // front of the dino sprite is at 424: already ~24 units over the edge, still safe
    stepDino(edge, 0.001);
    expect(edge.players.X.hits).toBe(0);
    const over = game([pit(400, 70)]);
    over.players.X.x = 392; // clearly over the gap now
    stepDino(over, 0.001);
    expect(over.players.X.hits).toBe(1);
  });
});

describe("item boxes", () => {
  it("a ground box is collected by running through it, once", () => {
    const s = game([], [box(300, 0, "turbo")]);
    stepDino(s, 1.3);
    expect(s.players.X.item).toBe("turbo");
    expect(s.players.X.taken).toEqual([0]);
    expect(s.players.O.item).toBe("turbo"); // the other lane has its own copy of the box
  });
  it("a high box can only be grabbed by jumping", () => {
    const run = game([], [box(500, AIR_BOX)]);
    stepDino(run, 2);
    expect(run.players.X.item).toBeNull();
    const jump = game([], [box(500, AIR_BOX)]);
    runJumpingAt(jump, 440, 2);
    expect(jump.players.X.item).toBe("turbo");
    const duck = game([], [box(500, AIR_BOX)]);
    setDuck(duck, "X", true);
    stepDino(duck, 2);
    expect(duck.players.X.item).toBeNull(); // ducking on the ground doesn't reach it either
  });
  it("hands-full players leave the box for later; boxes are per-player", () => {
    const s = game([], [box(300, 0)]);
    s.players.X.item = "sabotage";
    stepDino(s, 1.5);
    expect(s.players.X.item).toBe("sabotage");
    expect(s.players.X.taken).toEqual([]);
    expect(s.players.O.item).toBe("turbo");
  });
  it("turbo: big speed burst for a few seconds, then back to normal", () => {
    const s = game();
    s.players.X.item = "turbo";
    stepDino(s, 0.5);
    expect(useItem(s, "X")).toBe(true);
    expect(s.players.X.item).toBeNull();
    stepDino(s, 0.1);
    expect(s.players.X.vx).toBeCloseTo(s.players.X.speed * BOOST_MULT, 0);
    expect(s.players.X.x - s.players.O.x).toBeGreaterThan(0);
    const lead = s.players.X.x - s.players.O.x;
    stepDino(s, 2);
    expect(s.players.X.x - s.players.O.x).toBeGreaterThan(lead + 150);
    stepDino(s, 1);
    expect(s.players.X.boost).toBe(0);
    expect(s.players.X.vx).toBe(s.players.X.speed);
  });
  it("a crash kills the turbo", () => {
    const s = game([cactus(400)]);
    s.players.X.item = "turbo";
    stepDino(s, 0.2); useItem(s, "X");
    stepDino(s, 1.5);
    expect(s.players.X.hits).toBe(1);
    expect(s.players.X.boost).toBe(0);
  });
  it("sabotage: drops two cacti in the OPPONENT's lane ahead of them, not yours", () => {
    const s = game();
    s.players.X.item = "sabotage";
    stepDino(s, 0.3);
    expect(useItem(s, "X")).toBe(true);
    expect(s.players.X.drops).toHaveLength(0);
    const d = s.players.O.drops;
    expect(d).toHaveLength(2);
    expect(d[0].x - s.players.O.x).toBeGreaterThanOrEqual(560);
    expect(s.players.X.item).toBeNull();
  });
  it("a dropped hazard really crashes the victim, and can be jumped", () => {
    const s = game();
    s.players.X.item = "sabotage";
    useItem(s, "X");
    stepDino(s, 3);
    expect(s.players.O.hits).toBe(1);
    expect(s.players.X.hits).toBe(0);

    const j = game();
    j.players.X.item = "sabotage";
    useItem(j, "X");
    runJumpingAt(j, j.players.O.drops[0].x - 100, 3, "O");
    expect(j.players.O.hits).toBe(0);
  });
  it("sabotage never lands inside another obstacle (always beatable)", () => {
    const s = game([beam(700, 400)]); // a long beam right where the hazard would go
    s.players.X.item = "sabotage";
    useItem(s, "X");
    for (const d of s.players.O.drops) expect(d.x).toBeGreaterThan(700 + 400 - 1);
    // and with nowhere fair to drop it, the item just fizzles
    const blocked = game([beam(500, 3000)]);
    blocked.players.X.item = "sabotage";
    expect(useItem(blocked, "X")).toBe(true);
    expect(blocked.players.O.drops).toHaveLength(0);
    expect(blocked.players.X.item).toBeNull();
  });
  it("using an empty hand does nothing", () => {
    const s = game();
    expect(useItem(s, "X")).toBe(false);
  });
});

describe("what decides a race", () => {
  it("two runners with identical clean runs tie in position, but ONE good play breaks it open", () => {
    const a = game([], [box(500, 0, "turbo")]);
    // Only X owns the box in this scenario: O has already taken it.
    a.players.O.taken = [0];
    stepDino(a, 1.5);
    expect(a.players.X.item).toBe("turbo");
    useItem(a, "X");
    stepDino(a, 6);
    expect(a.players.X.x).toBeGreaterThan(a.players.O.x + 200);
  });
});

describe("finish", () => {
  it("first to the line wins and the game stops", () => {
    const s = game();
    s.players.X.x = LENGTH - 5;
    stepDino(s, 0.1);
    expect(s.phase).toBe("done");
    expect(s.winner).toBe("X");
    const x = s.players.X.x;
    stepDino(s, 1);
    expect(s.players.X.x).toBe(x);
  });
  it("crossing in the same step: further ahead wins, equal is a draw", () => {
    const s = game();
    s.players.X.x = LENGTH - 1; s.players.O.x = LENGTH - 3;
    stepDino(s, 0.1);
    expect(s.winner).toBe("X");
    const d = game();
    d.players.X.x = LENGTH - 2; d.players.O.x = LENGTH - 2;
    stepDino(d, 0.1);
    expect(d.winner).toBe("draw");
  });
});

describe("snapshot", () => {
  it("is compact, omits the course and inputs, and carries item/boost/drops/taken", () => {
    const s = newDino(5);
    const v = dinoView(s);
    expect(Object.keys(v).sort()).toEqual(["countdown", "phase", "players", "seed", "time"]);
    expect(Object.keys(v.players.X)).not.toContain("jumpBuf");
    expect(Object.keys(v.players.X)).toEqual(expect.arrayContaining(["item", "boost", "drops", "taken", "vx"]));
    expect(JSON.stringify(v).length).toBeLessThan(700);
  });
});
