// Dino Race: constants + deterministic course generation, shared by the server (simulation)
// and the client (drawing). Units are "pixels" of a logical lane; y is height above ground.
import type { Mark } from "./types";

export const LENGTH = 20_000; // finish line (world x)
export const GRAVITY = 2400;
export const JUMP_V = 800; // peak ~133 high, ~0.67 s in the air
export const FAST_FALL = 3; // gravity multiplier while ducking in the air
export const BASE_SPEED = 320;
export const MAX_SPEED = 650;
export const ACCEL = 12; // speed gained per second of clean running
export const STUN_TIME = 0.6; // frozen after a crash
export const GHOST_TIME = 1.4; // invulnerable (blinking) after a crash, so you can't be re-hit while stuck
export const JUMP_BUFFER = 0.12; // a jump pressed slightly early still counts on landing
export const COUNTDOWN = 3.4;

export const BOOST_TIME = 2.4; // seconds of turbo
export const BOOST_MULT = 1.45; // turbo speed multiplier (can exceed MAX_SPEED)
export const MUD_MULT = 0.5; // running through mud on the ground
export const SABOTAGE_AHEAD = 560; // how far ahead of the victim the hazard is dropped
export const BOX_SIZE = 38;
export const AIR_BOX = 70; // height of a "jump to grab" box (a runner on the ground can't reach it)
export const PICK_PAD_X = 26; // pickups are forgiving: you grab a box when you're this close...
export const PICK_PAD_Y = 16; // ...horizontally and vertically (jumping anywhere near an air box works)

export const DINO_W = 44;
export const DINO_H = 47;
export const DUCK_W = 59;
export const DUCK_H = 30;
export const HITBOX_INSET = 7; // forgiving hitboxes

/**
 *  cactus  jump over it (also the "tall wall" variant)
 *  bird    low: jump · mid: duck (or jump) · high: run under
 *  pit     a gap in the ground: jump across or you fall in
 *  beam    wide overhead bar: duck under it (a jump hits it)
 *  mud     slows you to half speed while your feet are on it: jump over to keep your speed
 */
export type ObstacleKind = "cactus" | "bird" | "pit" | "beam" | "mud";
export interface Obstacle {
  kind: ObstacleKind;
  x: number; // left edge, world coordinates
  w: number;
  h: number;
  bottom: number; // height of the bottom edge above ground
}

export type ItemKind = "turbo" | "sabotage";
export interface Box {
  x: number;
  bottom: number; // 0 = on the ground, AIR_BOX = needs a jump to grab
  item: ItemKind; // the same box gives the same item to both players
}
export interface Course { obstacles: Obstacle[]; boxes: Box[] }

/** Small, fast, seedable PRNG (mulberry32) so both sides build the identical course. */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Bird heights: LOW needs a jump, MID needs a duck, HIGH can be run under. */
export const BIRD_BOTTOMS = [15, 40, 85] as const;

export function generateCourse(seed: number): Course {
  const rnd = mulberry32(seed);
  const obstacles: Obstacle[] = [];
  const boxes: Box[] = [];
  let x = 1400; // run-up before the first obstacle

  type Pick = "cactus" | "wall" | "bird" | "pit" | "beam" | "mud";
  const pools: Record<"early" | "mid" | "late", Pick[]> = {
    early: ["cactus", "cactus", "cactus", "wall"],
    mid: ["cactus", "cactus", "wall", "pit", "mud"],
    late: ["cactus", "cactus", "wall", "bird", "pit", "beam", "mud"],
  };
  const bags: Record<"early" | "mid" | "late", Pick[]> = { early: [], mid: [], late: [] };
  const draw = (phase: "early" | "mid" | "late"): Pick => {
    const bag = bags[phase];
    if (!bag.length) {
      bag.push(...pools[phase]);
      for (let i = bag.length - 1; i > 0; i--) { // Fisher-Yates with the seeded PRNG
        const j = Math.floor(rnd() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
    }
    return bag.pop()!;
  };

  const cactus = (w: number, h: number) => {
    obstacles.push({ kind: "cactus", x, w, h, bottom: 0 });
    x += w + 2;
  };

  while (x < LENGTH + 300) {
    // The course gets nastier the further you go: cacti first, then walls/pits/mud, then birds and beams.
    // Hurdles are drawn from shuffled "bags", so every type shows up regularly instead of clumping by chance.
    const kind = draw(x < 2500 ? "early" : x < 3500 ? "mid" : "late");

    switch (kind) {
      case "cactus": {
        const n = rnd() < 0.55 ? 1 : rnd() < 0.8 ? 2 : 3; // single, double or triple
        for (let i = 0; i < n; i++) cactus(Math.round(14 + rnd() * 8), Math.round(32 + rnd() * 22));
        break;
      }
      case "wall":
        cactus(20, Math.round(70 + rnd() * 14)); // tall: needs a proper jump
        break;
      case "bird":
        obstacles.push({ kind: "bird", x, w: 46, h: 30, bottom: BIRD_BOTTOMS[Math.floor(rnd() * 3)] });
        x += 46;
        break;
      case "pit": {
        const w = Math.round(70 + rnd() * 35); // narrow enough to jump comfortably at any speed
        obstacles.push({ kind: "pit", x, w, h: 0, bottom: 0 });
        x += w;
        break;
      }
      case "beam": {
        const w = Math.round(120 + rnd() * 60);
        obstacles.push({ kind: "beam", x, w, h: 55, bottom: 40 });
        x += w;
        break;
      }
      case "mud": {
        const w = Math.round(180 + rnd() * 80);
        obstacles.push({ kind: "mud", x, w, h: 0, bottom: 0 });
        x += w;
        break;
      }
    }

    const gap = 520 + rnd() * 560; // always enough room to land and re-jump (even at top speed)
    // An item box floats in the middle of many gaps; half of them are up high (jump to grab).
    if (rnd() < 0.55) {
      boxes.push({ x: Math.round(x + gap * 0.5 - BOX_SIZE / 2), bottom: rnd() < 0.55 ? AIR_BOX : 0, item: rnd() < 0.5 ? "turbo" : "sabotage" });
    }
    x += gap;
  }
  return { obstacles, boxes };
}

export interface DinoBox { x0: number; x1: number; y0: number; y1: number }

/** The dino's collision box (standing, or the low ducking box when ducking on the ground). */
export function dinoBox(x: number, y: number, duck: boolean): DinoBox {
  const ducking = duck && y === 0;
  const w = ducking ? DUCK_W : DINO_W;
  const h = ducking ? DUCK_H : DINO_H;
  return { x0: x + HITBOX_INSET, x1: x + w - HITBOX_INSET, y0: y + 3, y1: y + h - 4 };
}

/** Does this obstacle crash a runner with this collision box? (Mud never crashes, it just slows.) */
export function hits(box: DinoBox, o: Obstacle): boolean {
  if (o.kind === "mud") return false;
  // feet on the ground over the gap; the outer 22 units of each edge are safe (you only fall if you're clearly over it)
  if (o.kind === "pit") return box.y0 < 9 && box.x1 > o.x + 22 && box.x0 < o.x + o.w - 22;
  return box.x1 > o.x + 2 && box.x0 < o.x + o.w - 2 && box.y1 > o.bottom + 2 && box.y0 < o.bottom + o.h - 2;
}

/** Is a runner (feet on the ground) standing in a mud patch? */
export function inMud(x: number, y: number, o: Obstacle): boolean {
  const cx = x + DINO_W / 2;
  return o.kind === "mud" && y === 0 && cx >= o.x && cx <= o.x + o.w;
}

export function grabsBox(box: DinoBox, b: Box): boolean {
  return (
    box.x1 + PICK_PAD_X > b.x && box.x0 - PICK_PAD_X < b.x + BOX_SIZE &&
    box.y1 + PICK_PAD_Y > b.bottom && box.y0 - PICK_PAD_Y < b.bottom + BOX_SIZE
  );
}

/** Marks used as lane owners: X = host, O = guest. */
export const LANES: Mark[] = ["X", "O"];
