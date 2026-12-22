// Pure Dino Race simulation. Fixed-step physics, no I/O, no clock: tests drive it with dt.
//
// Rules: both players run the SAME course (same seed). First to reach LENGTH wins.
//  - Crashing into an obstacle is a stumble, not death: freeze briefly, lose speed, flash invulnerable.
//  - Pits (jump), beams (duck), mud (jump to keep your speed), tall walls (jump high), birds (duck/jump/run under).
//  - Item boxes: grab one (often high up) to hold ONE item. TURBO = speed burst. SABOTAGE = drops
//    cacti in the opponent's lane ahead of them. Boxes give both players the same items, so the
//    winner is whoever grabs, uses and dodges best.
import type { DinoPlayerView, DinoView, Mark } from "../shared/types";
import {
  ACCEL, BASE_SPEED, BOOST_MULT, BOOST_TIME, BOX_SIZE, COUNTDOWN, FAST_FALL, GHOST_TIME, GRAVITY, JUMP_BUFFER, JUMP_V,
  LENGTH, MAX_SPEED, MUD_MULT, SABOTAGE_AHEAD, STUN_TIME, dinoBox, generateCourse, grabsBox, hits, inMud,
  type Box, type Obstacle,
} from "../shared/dino";

export interface DinoPlayer extends Omit<DinoPlayerView, "drops" | "taken"> {
  jumpBuf: number; // seconds of remaining "jump pressed" memory
  drops: Obstacle[]; // hazards the opponent dropped in this runner's lane
  taken: number[];
}

export interface DinoState {
  seed: number;
  course: Obstacle[]; // derived from seed; never sent over the wire
  boxes: Box[];
  phase: "countdown" | "running" | "done";
  countdown: number;
  time: number;
  players: Record<Mark, DinoPlayer>;
  winner: Mark | "draw" | null;
}

const newPlayer = (): DinoPlayer => ({
  x: 0, y: 0, vy: 0, speed: BASE_SPEED, vx: 0, duck: false, stun: 0, ghost: 0, hits: 0,
  item: null, boost: 0, drops: [], taken: [], jumpBuf: 0,
});

const other = (m: Mark): Mark => (m === "X" ? "O" : "X");

export function newDino(seed: number): DinoState {
  const c = generateCourse(seed);
  return {
    seed, course: c.obstacles, boxes: c.boxes, phase: "countdown", countdown: COUNTDOWN, time: 0,
    players: { X: newPlayer(), O: newPlayer() }, winner: null,
  };
}

/** Input: "jump pressed" (edge). Remembered briefly so slightly-early presses still work. */
export function pressJump(s: DinoState, m: Mark) {
  if (s.phase !== "done") s.players[m].jumpBuf = JUMP_BUFFER;
}
export function setDuck(s: DinoState, m: Mark, down: boolean) {
  s.players[m].duck = down;
}

/**
 * Input: use the held item. Returns true if something happened.
 * Sabotage drops two cacti ahead of the opponent, nudged forward to a clear stretch so it is
 * always beatable (never inside a pit/beam/other obstacle).
 */
export function useItem(s: DinoState, m: Mark): boolean {
  const p = s.players[m];
  if (s.phase !== "running" || !p.item) return false;
  if (p.item === "turbo") {
    p.boost = BOOST_TIME;
  } else {
    const victim = s.players[other(m)];
    let spot: number | null = null;
    for (let d = SABOTAGE_AHEAD; d <= SABOTAGE_AHEAD + 900; d += 40) {
      const x = victim.x + d;
      const blocked = [...s.course, ...victim.drops].some((o) => o.x < x + 180 && o.x + o.w > x - 140);
      if (!blocked) { spot = x; break; }
    }
    if (spot === null) { p.item = null; return true; } // nowhere fair to drop it: the item fizzles
    victim.drops.push({ kind: "cactus", x: spot, w: 20, h: 56, bottom: 0 }, { kind: "cactus", x: spot + 38, w: 20, h: 56, bottom: 0 });
  }
  p.item = null;
  return true;
}

const STEP = 1 / 60;

/** Advance the simulation by dt seconds (split into small steps so nothing tunnels through obstacles). */
export function stepDino(s: DinoState, dt: number): void {
  let left = dt;
  while (left > 1e-9 && s.phase !== "done") {
    const h = Math.min(STEP, left);
    left -= h;
    step(s, h);
  }
}

function step(s: DinoState, dt: number) {
  if (s.phase === "countdown") {
    s.countdown -= dt;
    if (s.countdown <= 0) { s.phase = "running"; s.countdown = 0; }
    return;
  }
  s.time += dt;
  for (const m of ["X", "O"] as Mark[]) stepPlayer(s, s.players[m], dt);

  const done = (["X", "O"] as Mark[]).filter((m) => s.players[m].x >= LENGTH);
  if (done.length) {
    s.phase = "done";
    if (done.length === 2) {
      const [a, b] = [s.players.X.x, s.players.O.x];
      s.winner = a === b ? "draw" : a > b ? "X" : "O";
    } else s.winner = done[0];
  }
}

function stepPlayer(s: DinoState, p: DinoPlayer, dt: number) {
  p.jumpBuf = Math.max(0, p.jumpBuf - dt);
  p.ghost = Math.max(0, p.ghost - dt);
  p.boost = Math.max(0, p.boost - dt);
  const stunned = p.stun > 0;
  if (stunned) p.stun = Math.max(0, p.stun - dt);

  // Horizontal: frozen while stunned; otherwise keep accelerating (turbo and mud change the effective speed).
  let mult = p.boost > 0 ? BOOST_MULT : 1;
  if (p.y === 0 && s.course.some((o) => o.kind === "mud" && o.x < p.x + 80 && o.x + o.w > p.x && inMud(p.x, p.y, o))) mult *= MUD_MULT;
  if (!stunned) p.speed = Math.min(MAX_SPEED, p.speed + ACCEL * dt);
  p.vx = stunned ? 0 : p.speed * mult;
  p.x += p.vx * dt;

  // Vertical
  const onGround = p.y === 0 && p.vy === 0;
  if (onGround && p.jumpBuf > 0 && !stunned) { p.vy = JUMP_V; p.jumpBuf = 0; }
  if (p.y > 0 || p.vy > 0) {
    p.vy -= GRAVITY * (p.duck && p.y > 0 ? FAST_FALL : 1) * dt;
    p.y += p.vy * dt;
    if (p.y <= 0) { p.y = 0; p.vy = 0; }
  }

  const box = dinoBox(p.x, p.y, p.duck);

  // Item boxes: grab one if your hands are empty (a box you can't take stays for later).
  if (!p.item) {
    for (let i = 0; i < s.boxes.length; i++) {
      const b = s.boxes[i];
      if (b.x > p.x + 120) break;
      if (b.x + BOX_SIZE < p.x || p.taken.includes(i)) continue;
      if (grabsBox(box, b)) { p.item = b.item; p.taken.push(i); break; }
    }
  }

  // Collision (not while stunned or flashing invulnerable)
  if (!stunned && p.ghost <= 0) {
    const crash = (list: Obstacle[]) => {
      for (const o of list) {
        if (o.x > p.x + 120) break; // lists are sorted by x
        if (o.x + o.w < p.x) continue;
        if (hits(box, o)) return true;
      }
      return false;
    };
    if (crash(s.course) || crash(p.drops)) {
      p.stun = STUN_TIME;
      p.ghost = STUN_TIME + GHOST_TIME;
      p.speed = BASE_SPEED;
      p.boost = 0; // a crash kills your turbo
      p.hits++;
    }
  }
  // Forget dropped hazards well behind us.
  if (p.drops.length && p.drops[0].x + p.drops[0].w < p.x - 200) p.drops.shift();
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Compact snapshot sent to clients (~30x per second). */
export function dinoView(s: DinoState): DinoView {
  const pv = (p: DinoPlayer): DinoPlayerView => ({
    x: r1(p.x), y: r1(p.y), vy: Math.round(p.vy), speed: Math.round(p.speed), vx: Math.round(p.vx), duck: p.duck,
    stun: r1(p.stun), ghost: r1(p.ghost), hits: p.hits, item: p.item, boost: r1(p.boost),
    drops: p.drops.map((d) => ({ x: Math.round(d.x), w: d.w, h: d.h })), taken: p.taken.slice(),
  });
  return {
    seed: s.seed, phase: s.phase, countdown: Math.round(s.countdown * 100) / 100, time: r1(s.time),
    players: { X: pv(s.players.X), O: pv(s.players.O) },
  };
}
