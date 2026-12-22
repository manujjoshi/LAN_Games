// Fairness check: a simple autopilot with decent (not superhuman) timing must be able to finish
// every generated course without crashing. If this fails, the course contains an unfair spot.
import { describe, expect, it } from "vitest";
import { newDino, pressJump, setDuck, stepDino, type DinoState } from "./dino";
import { LENGTH } from "../shared/dino";
import type { Mark } from "../shared/types";

function autopilot(s: DinoState, m: Mark) {
  const p = s.players[m];
  const vx = Math.max(p.vx, p.speed);
  const front = p.x + 22;
  // Nearest hurdle we still have to deal with (skip mud and high birds: harmless)
  const next = [...s.course, ...p.drops].filter((o) => o.x + o.w > p.x + 7 && o.kind !== "mud" && !(o.kind === "bird" && o.bottom >= 80))
    .sort((a, b) => a.x - b.x)[0];
  let duck = false;
  if (next) {
    const centre = next.x + next.w / 2 - front;
    const needsDuck = next.kind === "beam" || (next.kind === "bird" && next.bottom === 40);
    if (needsDuck) duck = next.x - (p.x + 45) < vx * 0.15 + 20;
    else if (centre <= vx * 0.335 && p.y === 0) pressJump(s, m);
  }
  setDuck(s, m, duck);
}

function race(seed: number) {
  const s = newDino(seed);
  stepDino(s, 3.6); // countdown
  while (s.phase === "running" && s.time < 120) {
    autopilot(s, "X");
    stepDino(s, 1 / 60);
  }
  return s;
}

describe("every course is beatable", () => {
  it.each(Array.from({ length: 40 }, (_, i) => i + 1))("seed %i: autopilot finishes with no crashes in a sane time", (seed) => {
    const s = race(seed);
    expect(s.players.X.x).toBeGreaterThanOrEqual(LENGTH);
    expect(s.players.X.hits).toBe(0);
    // clean run should take roughly 30-50 s (target race length)
    expect(s.time).toBeGreaterThan(28);
    expect(s.time).toBeLessThan(52);
  });
});
