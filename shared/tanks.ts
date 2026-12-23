// Tank Duel (turn-based artillery): constants, weapon catalogue, terrain and the shot simulation.
// Shared so the server can simulate and the client can replay (craters use the same code both sides).
// Screen coordinates: x to the right, y DOWN. The terrain is a heightmap: terrain[x] = y of the surface.
import type { Mark } from "./types";

export const W = 900;
export const H = 520;
export const FLOOR = H - 8; // bedrock: craters never go deeper than this
export const GRAV = 380; // px/s^2
export const VMAX = 760; // muzzle speed at power 100 (px/s)
export const STEP = 1 / 30; // spacing of recorded path samples (s)
const DT = 1 / 120; // simulation step
const MAX_TIME = 16;
export const TANK_R = 13; // hit radius of a tank
export const TANK_RISE = 9; // tank centre sits this far above the ground
export const PIVOT_RISE = 15; // barrel pivot height above the ground
export const BARREL = 24;
export const MOVE_STEP = 4;
export const MOVE_FUEL = 80; // px a tank may drive per turn
export const MIN_GAP = 40; // tanks can't get closer than this
export const ROUNDS = 10; // shots per player = weapons each player drafts
export const SPAWN_X: Record<Mark, number> = { X: 110, O: W - 110 };

export type Behavior = "shell" | "fan" | "mirv" | "roller" | "leap" | "digger";

export interface Weapon {
  id: string;
  name: string;
  tier: 1 | 2 | 3; // 1 light, 2 medium, 3 heavy
  desc: string;
  b: Behavior;
  r: number; // blast radius (final blast for leap / digger-with-final uses fr)
  dmg: number; // max points for a direct hit
  kind?: "blast" | "dirt";
  grav?: number; // gravity multiplier (sniper flies flatter)
  n?: number; // fan: shots, mirv: children
  spread?: number; // fan: degrees between shots, mirv: px/s between children
  sub?: { r: number; dmg: number }; // mirv child / leap hop blast
  hops?: number; // leap: total impacts
  steps?: number; // digger: tunnel blasts
  fr?: number; // digger: final blast radius
  fd?: number; // digger: final blast points
}

export const WEAPONS: Weapon[] = [
  // ---- light ----
  { id: "baby_missile", name: "Mini Rocket", tier: 1, b: "shell", r: 22, dmg: 24, desc: "A small, reliable shell." },
  { id: "sniper", name: "Sniper", tier: 1, b: "shell", r: 12, dmg: 34, grav: 0.3, desc: "Flies almost flat. Tiny blast, so aim true." },
  { id: "dirt_slinger", name: "Dirt Lobber", tier: 1, b: "shell", r: 40, dmg: 0, kind: "dirt", desc: "Piles dirt where it lands. Bury your rival or build cover." },
  { id: "baby_roller", name: "Mini Roller", tier: 1, b: "roller", r: 28, dmg: 30, desc: "Lands, then rolls downhill towards trouble." },
  { id: "double_shot", name: "Double Shot", tier: 1, b: "fan", n: 2, spread: 6, r: 20, dmg: 22, desc: "Two shells side by side." },
  { id: "hopper", name: "Hopper", tier: 1, b: "leap", hops: 2, sub: { r: 14, dmg: 14 }, r: 26, dmg: 28, desc: "Bounces once, then blows." },
  { id: "mini_digger", name: "Mini Burrower", tier: 1, b: "digger", steps: 4, r: 14, dmg: 12, desc: "Drills a short tunnel into the ground." },
  { id: "splitter", name: "Splitter", tier: 1, b: "mirv", n: 3, spread: 40, sub: { r: 17, dmg: 19 }, r: 17, dmg: 19, desc: "Splits into three at the top of its arc." },
  { id: "firecracker", name: "Firecracker", tier: 1, b: "fan", n: 4, spread: 4, r: 14, dmg: 15, desc: "A burst of four tiny shells." },
  // ---- medium ----
  { id: "missile", name: "Rocket", tier: 2, b: "shell", r: 34, dmg: 40, desc: "A solid all-rounder." },
  { id: "twin_rocket", name: "Twin Rocket", tier: 2, b: "fan", n: 2, spread: 8, r: 30, dmg: 34, desc: "Two strong rockets side by side." },
  { id: "hail", name: "Hail", tier: 2, b: "fan", n: 5, spread: 5, r: 17, dmg: 19, desc: "A wide spray of five shells." },
  { id: "marksman", name: "Marksman", tier: 2, b: "shell", r: 22, dmg: 62, grav: 0.3, desc: "Flat, fast and punchy." },
  { id: "triple_shot", name: "Triple Shot", tier: 2, b: "fan", n: 3, spread: 7, r: 24, dmg: 28, desc: "Three shells in a fan." },
  { id: "roller", name: "Roller", tier: 2, b: "roller", r: 42, dmg: 46, desc: "Rolls along the ground, then explodes." },
  { id: "leap_frog", name: "Bounder", tier: 2, b: "leap", hops: 3, sub: { r: 20, dmg: 20 }, r: 36, dmg: 40, desc: "Bounces twice, then a big finish." },
  { id: "mirv", name: "Triple Burst", tier: 2, b: "mirv", n: 3, spread: 55, sub: { r: 28, dmg: 32 }, r: 28, dmg: 32, desc: "Three warheads rain down from the apex." },
  { id: "cluster_bomb", name: "Bomblet Pack", tier: 2, b: "mirv", n: 5, spread: 45, sub: { r: 20, dmg: 22 }, r: 20, dmg: 22, desc: "Five bomblets from the apex." },
  { id: "tunneler", name: "Burrower", tier: 2, b: "digger", steps: 8, r: 18, dmg: 16, desc: "Burrows a long tunnel along its path." },
  { id: "mound_maker", name: "Hill Builder", tier: 2, b: "shell", r: 64, dmg: 0, kind: "dirt", desc: "A big heap of dirt." },
  // ---- heavy ----
  { id: "big_missile", name: "Big Rocket", tier: 3, b: "shell", r: 50, dmg: 58, desc: "Large crater, large points." },
  { id: "baby_nuke", name: "Mini Nuke", tier: 3, b: "shell", r: 64, dmg: 72, desc: "Not so baby." },
  { id: "nuke", name: "Nuke", tier: 3, b: "shell", r: 92, dmg: 100, desc: "Enormous blast. Even a near miss pays." },
  { id: "heavy_roller", name: "Boulder Bomb", tier: 3, b: "roller", r: 60, dmg: 68, desc: "A huge boulder of explosives." },
  { id: "mega_mirv", name: "Quad Burst", tier: 3, b: "mirv", n: 4, spread: 60, sub: { r: 42, dmg: 46 }, r: 42, dmg: 46, desc: "Four big warheads." },
  { id: "landslide", name: "Landslide", tier: 3, b: "shell", r: 96, dmg: 0, kind: "dirt", desc: "Buries a whole area under dirt." },
  { id: "skipper", name: "Skipper", tier: 3, b: "leap", hops: 4, sub: { r: 20, dmg: 22 }, r: 46, dmg: 52, desc: "Skips three times, then a heavy finish." },
  { id: "bunker_buster", name: "Bunker Buster", tier: 3, b: "digger", steps: 3, r: 20, dmg: 6, fr: 56, fd: 72, desc: "Digs down, then detonates deep." },
];

export const WEAPON_BY_ID: Record<string, Weapon> = Object.fromEntries(WEAPONS.map((w) => [w.id, w]));

// ---------- seeded randomness ----------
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

// ---------- terrain ----------
export function groundAt(T: number[], x: number): number {
  if (x <= 0) return T[0];
  if (x >= W - 1) return T[W - 1];
  const i = Math.floor(x), f = x - i;
  return T[i] * (1 - f) + T[i + 1] * f;
}

export function makeTerrain(seed: number): number[] {
  const rnd = mulberry32(seed);
  const waves = Array.from({ length: 4 }, () => ({
    amp: 18 + rnd() * 34,
    len: 140 + rnd() * 320,
    ph: rnd() * Math.PI * 2,
  }));
  const ridge = 40 + rnd() * 80; // a central hill to shoot over
  const T: number[] = [];
  for (let x = 0; x < W; x++) {
    let y = 345;
    for (const w of waves) y += w.amp * Math.sin((2 * Math.PI * x) / w.len + w.ph);
    y -= ridge * Math.exp(-(((x - W / 2) / 110) ** 2));
    T.push(Math.min(440, Math.max(190, y)));
  }
  // level pads so both tanks start on flat ground
  for (const m of ["X", "O"] as Mark[]) {
    const cx = SPAWN_X[m], level = T[cx];
    for (let x = 0; x < W; x++) {
      const d = Math.abs(x - cx);
      if (d <= 28) T[x] = level;
      else if (d < 70) T[x] = level + (T[x] - level) * ((d - 28) / 42);
    }
  }
  return T.map((y) => Math.round(y));
}

export interface Blast {
  t: number; // seconds after the shot was fired
  x: number;
  y: number;
  r: number;
  kind: "blast" | "dirt";
  gain: [number, number]; // points scored by X and O from this blast
}

/** Carve (or pile up) terrain. Used by the server simulation AND by clients replaying a shot. */
export function applyBlast(T: number[], b: Pick<Blast, "x" | "y" | "r" | "kind">) {
  const x0 = Math.max(0, Math.floor(b.x - b.r)), x1 = Math.min(W - 1, Math.ceil(b.x + b.r));
  for (let x = x0; x <= x1; x++) {
    const dx = x + 0.5 - b.x;
    if (Math.abs(dx) >= b.r) continue;
    const dy = Math.sqrt(b.r * b.r - dx * dx);
    const top = b.y - dy, bottom = b.y + dy, s = T[x];
    if (b.kind === "blast") {
      if (top <= s && bottom > s) T[x] = Math.min(FLOOR, Math.round(bottom));
    } else if (bottom >= s && top < s) {
      T[x] = Math.max(30, Math.round(top));
    }
  }
}

// ---------- shots ----------
export interface ShotPath {
  t0: number; // spawn time
  pts: number[]; // x,y pairs every STEP seconds from t0 (last pair is where it ended)
  roll?: boolean;
}

export interface ShotResult {
  id: number;
  shooter: Mark;
  weapon: string;
  angle: number;
  power: number;
  paths: ShotPath[];
  blasts: Blast[]; // sorted by time
  duration: number; // seconds until everything has finished
  gain: Record<Mark, number>;
}

interface Proj {
  path: ShotPath;
  x: number; y: number; vx: number; vy: number;
  kind: Behavior | "child";
  blast: { r: number; dmg: number; kind: "blast" | "dirt" };
  mode: "fly" | "roll";
  hops: number;
  rv: number; rollT: number; slow: number;
  apex: boolean;
  alive: boolean;
  g: number;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const other = (m: Mark): Mark => (m === "X" ? "O" : "X");

export function muzzle(T: number[], x: number, angleDeg: number) {
  const a = (angleDeg * Math.PI) / 180;
  const px = x, py = groundAt(T, x) - PIVOT_RISE;
  return { px, py, dx: Math.cos(a), dy: -Math.sin(a), mx: px + Math.cos(a) * BARREL, my: py - Math.sin(a) * BARREL };
}

/**
 * Fire one weapon. Returns the recorded shot (for replay) and the terrain AFTER it.
 * Points go to the player who was NOT hit, so shooting yourself gifts your rival points.
 */
export function simulateShot(
  terrain: number[],
  xs: Record<Mark, number>,
  shooter: Mark,
  w: Weapon,
  angleDeg: number,
  power: number,
): { result: Omit<ShotResult, "id">; terrain: number[] } {
  const T = terrain.slice();
  const blasts: Blast[] = [];
  const paths: ShotPath[] = [];
  const gain: Record<Mark, number> = { X: 0, O: 0 };
  const centres: Record<Mark, { x: number; y: number }> = {
    X: { x: xs.X, y: groundAt(T, xs.X) - TANK_RISE },
    O: { x: xs.O, y: groundAt(T, xs.O) - TANK_RISE },
  };
  const live: Proj[] = [];
  let t = 0;

  const endTime = (p: Proj) => r3(p.path.t0 + (p.path.pts.length / 2 - 1) * STEP);
  const record = (p: Proj) => p.path.pts.push(r1(p.x), r1(p.y));

  const boom = (x: number, y: number, r: number, dmg: number, kind: "blast" | "dirt", at: number) => {
    const g: [number, number] = [0, 0];
    if (kind === "blast" && dmg > 0) {
      for (const m of ["X", "O"] as Mark[]) {
        const c = centres[m];
        const d = Math.hypot(c.x - x, c.y - y), reach = r + TANK_R;
        if (d < reach) {
          const pts = Math.max(1, Math.round(dmg * (1 - d / reach)));
          const winner = other(m);
          g[winner === "X" ? 0 : 1] += pts;
          gain[winner] += pts;
        }
      }
    }
    const b: Blast = { t: r3(at), x: r1(x), y: r1(y), r, kind, gain: g };
    blasts.push(b);
    applyBlast(T, b);
  };

  const spawn = (x: number, y: number, vx: number, vy: number, kind: Proj["kind"], blast: Proj["blast"], hops = 0) => {
    const path: ShotPath = { t0: r3(t), pts: [] };
    paths.push(path);
    const p: Proj = {
      path, x, y, vx, vy, kind, blast, mode: "fly", hops, rv: 0, rollT: 0, slow: 0, apex: false, alive: true,
      g: GRAV * (w.grav ?? 1),
    };
    record(p);
    live.push(p);
    return p;
  };

  const die = (p: Proj) => {
    if (!p.alive) return;
    p.alive = false;
    record(p); // final sample = exact end position
  };
  const explode = (p: Proj, x = p.x, y = p.y, spec = p.blast) => {
    die(p);
    boom(x, y, spec.r, spec.dmg, spec.kind, endTime(p));
  };

  // ---- launch ----
  const speed = (Math.min(100, Math.max(0, power)) / 100) * VMAX;
  const main = { r: w.r, dmg: w.dmg, kind: w.kind ?? "blast" } as const;
  const fire = (deg: number, kind: Proj["kind"], blast: Proj["blast"], hops = 0) => {
    const m = muzzle(T, xs[shooter], deg);
    spawn(m.mx, m.my, m.dx * speed, m.dy * speed, kind, blast, hops);
  };
  if (w.b === "fan") {
    const n = w.n ?? 2;
    for (let i = 0; i < n; i++) fire(angleDeg + (i - (n - 1) / 2) * (w.spread ?? 6), "child", main);
  } else if (w.b === "mirv") {
    fire(angleDeg, "mirv", { ...main, r: w.sub!.r, dmg: w.sub!.dmg });
  } else if (w.b === "leap") {
    fire(angleDeg, "leap", main, w.hops ?? 2);
  } else {
    fire(angleDeg, w.b, main);
  }

  // ---- simulate ----
  for (; t < MAX_TIME; t += DT) {
    let any = false;
    for (let i = 0; i < live.length; i++) {
      const p = live[i];
      if (!p.alive) continue;
      any = true;
      if (t + 1e-9 >= p.path.t0 + (p.path.pts.length / 2) * STEP) record(p);

      if (p.mode === "roll") {
        const slope = (groundAt(T, p.x + 3) - groundAt(T, p.x - 3)) / 6;
        p.rv += slope * 300 * DT;
        p.rv *= 1 - 0.5 * DT;
        p.x += p.rv * DT;
        p.rollT += DT;
        if (p.x < -40 || p.x > W + 40) { die(p); continue; }
        p.y = groundAt(T, p.x);
        p.slow = Math.abs(p.rv) < 14 ? p.slow + DT : 0;
        const hit = (["X", "O"] as Mark[]).some((m) => Math.hypot(p.x - centres[m].x, p.y - centres[m].y) < TANK_R + 4);
        if (hit || p.slow > 0.4 || p.rollT > 7) explode(p);
        continue;
      }

      p.vy += p.g * DT;
      p.x += p.vx * DT;
      p.y += p.vy * DT;
      if (p.x < -80 || p.x > W + 80 || p.y > H + 100) { die(p); continue; }

      // mirv: split at the top of the arc
      if (p.kind === "mirv" && !p.apex && p.vy >= 0) {
        p.apex = true;
        die(p);
        const n = w.n ?? 3, s = w.spread ?? 50;
        for (let k = 0; k < n; k++) spawn(p.x, p.y, p.vx + (k - (n - 1) / 2) * s, 0, "child", p.blast);
        continue;
      }

      const tankHit = (["X", "O"] as Mark[]).some((m) => Math.hypot(p.x - centres[m].x, p.y - centres[m].y) < TANK_R);
      const ground = p.x >= 0 && p.x < W ? groundAt(T, p.x) : Infinity;
      if (!tankHit && p.y < ground) continue;

      // ---- impact ----
      if (!tankHit) p.y = Math.min(p.y, ground);
      if (p.kind === "roller" && !tankHit) {
        p.mode = "roll";
        p.path.roll = true;
        const dir = Math.sign(p.vx) || 1;
        p.rv = dir * Math.max(110, Math.abs(p.vx) * 0.45);
        continue;
      }
      if (p.kind === "leap" && !tankHit) {
        if (p.hops > 1) {
          boom(p.x, p.y, w.sub!.r, w.sub!.dmg, "blast", t);
          p.hops--;
          p.y = groundAt(T, p.x) - 2;
          p.vy = -Math.max(150, Math.abs(p.vy) * 0.62);
          p.vx *= 0.9;
          continue;
        }
      }
      if (p.kind === "digger" && !tankHit) {
        die(p);
        let L = Math.hypot(p.vx, p.vy) || 1;
        let dx = p.vx / L, dy = Math.max(0.25, p.vy / L);
        L = Math.hypot(dx, dy); dx /= L; dy /= L;
        const steps = w.steps ?? 4, len = w.r * 0.9, at = endTime(p);
        let cx = p.x, cy = p.y;
        for (let k = 0; k < steps; k++) {
          boom(cx, cy, w.r, w.dmg, "blast", at + k * 0.07);
          cx += dx * len; cy += dy * len;
        }
        if (w.fr) boom(cx, cy, w.fr, w.fd ?? 0, "blast", at + steps * 0.07 + 0.1);
        continue;
      }
      explode(p);
    }
    if (!any) break;
  }
  for (const p of live) if (p.alive) die(p); // time cap

  blasts.sort((a, b) => a.t - b.t);
  let duration = 0;
  for (const b of blasts) duration = Math.max(duration, b.t);
  for (const p of paths) duration = Math.max(duration, p.t0 + (p.pts.length / 2 - 1) * STEP);

  return {
    result: { shooter, weapon: w.id, angle: angleDeg, power, paths, blasts, duration: r3(duration), gain },
    terrain: T,
  };
}

// ---------- what travels over the wire ----------
export interface TankLive {
  x: Record<Mark, number>;
  angle: Record<Mark, number>;
  power: Record<Mark, number>;
  fuel: number;
}

export interface TankView extends TankLive {
  terrain: number[]; // surface AFTER the latest shot
  phase: "draft" | "battle";
  pool: string[]; // every weapon in the shop
  picks: Record<Mark, string[]>; // weapons each player has drafted (10 each)
  pickTurn: Mark; // whose turn it is to draft
  picksEach: number;
  used: Record<Mark, string[]>;
  shots: number; // shots fired so far (both players)
  rounds: number;
  points: Record<Mark, number>; // totals AFTER the latest shot
  shot: ShotResult | null;
  turn: Mark;
}
