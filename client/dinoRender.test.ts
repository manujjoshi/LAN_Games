// @vitest-environment jsdom
// Smoke test: drawing never throws in any phase and does draw something. (jsdom has no canvas,
// so we record calls on a stand-in context.)
import { describe, expect, it } from "vitest";
import { drawRace, predict, type Theme } from "./dinoRender";
import { generateCourse } from "../shared/dino";
import type { DinoPlayerView, DinoView } from "../shared/types";

const theme: Theme = { fg: "#000", muted: "#555", lane: "#eee", card: "#fff", x: "#e80", o: "#18e", cactus: "#2a4", cloud: "#ddd", danger: "#c22" };
const P = (o: Partial<DinoPlayerView> = {}): DinoPlayerView => ({
  x: 3000, y: 0, vy: 0, speed: 400, vx: 400, duck: false, stun: 0, ghost: 0, hits: 0, item: null, boost: 0, drops: [], taken: [], ...o,
});

function recorder() {
  const calls: string[] = [];
  const ctx = new Proxy({} as any, {
    get: (_t, k: string) => (k === "measureText" ? () => ({ width: 10 }) : (..._a: unknown[]) => { calls.push(k); }),
    set: () => true,
  });
  return { ctx: ctx as CanvasRenderingContext2D, calls };
}
const view = (v: Partial<DinoView> = {}): DinoView => ({ seed: 9, phase: "running", countdown: 0, time: 5, players: { X: P(), O: P({ x: 2500 }) }, ...v });

describe("drawRace", () => {
  const course = generateCourse(9); // obstacles + item boxes
  const names = { X: "Me", O: "Them" };

  it.each([
    ["start of the course", view({ players: { X: P({ x: 0 }), O: P({ x: 0 }) } })],
    ["countdown", view({ phase: "countdown", countdown: 2.2, time: 0 })],
    ["running", view()],
    ["GO banner", view({ time: 0.2 })],
    ["jumping + ducking + stunned + blinking", view({ players: { X: P({ y: 90, vy: 300, ghost: 1, stun: 0.3, hits: 2 }), O: P({ duck: true }) } })],
    ["near the finish", view({ players: { X: P({ x: 19900 }), O: P({ x: 19990 }) } })],
    ["done", view({ phase: "done" })],
    ["holding items, turbo on, hazards dropped, boxes taken", view({ players: {
      X: P({ item: "sabotage", boost: 1.2, taken: [0, 1, 2], x: 4200 }),
      O: P({ item: "turbo", drops: [{ x: 3500, w: 20, h: 56 }, { x: 3538, w: 20, h: 56 }], x: 3000 }),
    } })],
  ])("renders the %s state without throwing", (_n, v) => {
    const { ctx, calls } = recorder();
    expect(() => drawRace(ctx, { view: v, at: 0 }, "X", names, course, theme, 123)).not.toThrow();
    expect(calls.filter((c) => c === "fillRect").length).toBeGreaterThan(30);
    expect(() => drawRace(ctx, { view: v, at: 0 }, "O", names, course, theme, 456)).not.toThrow(); // other seat's view
  });

  it("shows the countdown number", () => {
    const { ctx, calls } = recorder();
    drawRace(ctx, { view: view({ phase: "countdown", countdown: 3, time: 0 }), at: 0 }, "X", names, course, theme, 0);
    expect(calls).toContain("fillText");
  });
});

describe("predict (smoothing between 30 Hz snapshots)", () => {
  it("advances x by the actual speed (vx: includes turbo/mud) while running, not while stunned or before the race", () => {
    expect(predict(P({ x: 100, speed: 500, vx: 500 }), true, 20).x).toBeCloseTo(110, 5);
    expect(predict(P({ x: 100, speed: 500, vx: 725 }), true, 20).x).toBeCloseTo(114.5, 5); // turbo
    expect(predict(P({ x: 100, speed: 500, vx: 250 }), true, 20).x).toBeCloseTo(105, 5); // mud
    expect(predict(P({ x: 100, speed: 500, stun: 0.2, vx: 0 }), true, 20).x).toBe(100);
    expect(predict(P({ x: 100, speed: 500 }), false, 20).x).toBe(100);
  });
  it("follows the jump arc and never goes below the ground; extrapolation is capped at 100 ms", () => {
    const up = predict(P({ y: 50, vy: 600 }), true, 16);
    expect(up.y).toBeGreaterThan(50);
    expect(predict(P({ y: 1, vy: -800 }), true, 50).y).toBe(0);
    expect(predict(P({ x: 0, speed: 500, vx: 500 }), true, 5000).x).toBeCloseTo(50, 5);
  });
});
