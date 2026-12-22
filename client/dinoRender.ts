// Canvas drawing for Dino Race: two stacked lanes (you on top), a progress bar, countdown overlay.
// Pure drawing code: takes a 2D context (or anything shaped like one) so it can be smoke-tested.
import type { DinoPlayerView, DinoView, Mark } from "../shared/types";
import { BOX_SIZE, DINO_H, DUCK_H, GRAVITY, LENGTH, type Course, type Obstacle } from "../shared/dino";

export const W = 800; // logical size; the canvas is scaled to fit its container
export const LANE_H = 190;
export const BAR_H = 44;
export const H = BAR_H + LANE_H * 2;
export const DINO_X = 70; // where a runner sits on screen

export interface Theme { fg: string; muted: string; lane: string; card: string; x: string; o: string; cactus: string; cloud: string; danger: string }
const MUD = "#8b5e3c";
const GOLD = "#f59f00";

export function readTheme(): Theme {
  const cs = getComputedStyle(document.documentElement);
  const v = (n: string, d: string) => cs.getPropertyValue(n).trim() || d;
  return {
    fg: v("--text", "#1b2433"), muted: v("--muted", "#5d6b82"), lane: v("--cell", "#eef1f8"), card: v("--card", "#fff"),
    x: v("--x", "#e8590c"), o: v("--o", "#1c7ed6"), cactus: v("--win", "#2f9e44"), cloud: v("--border", "#d8deea"), danger: v("--danger", "#c92a2a"),
  };
}

export interface Snap { view: DinoView; at: number }

/** When each runner last picked something up (for the "+ TURBO!" pop-up). Reset on a new race. */
const pickup: Record<Mark, { item: string | null; at: number }> = { X: { item: null, at: -1e9 }, O: { item: null, at: -1e9 } };
let pickupSeed = -1;
export interface Ctx2D extends Partial<CanvasRenderingContext2D> {}

/** Extrapolate a runner from the last server snapshot (30/s) to the current frame (60/s). */
export function predict(p: DinoPlayerView, running: boolean, dtMs: number): DinoPlayerView {
  if (!running) return p;
  const dt = Math.min(0.1, Math.max(0, dtMs / 1000));
  let { x, y } = p;
  if (p.stun <= 0) x += p.vx * dt; // vx already includes turbo / mud
  if (y > 0 || p.vy > 0) y = Math.max(0, y + p.vy * dt - 0.5 * GRAVITY * dt * dt);
  return { ...p, x, y };
}

export function drawRace(
  ctx: CanvasRenderingContext2D,
  snap: Snap,
  you: Mark,
  names: Record<Mark, string>,
  course: Course,
  theme: Theme,
  now: number,
) {
  const v = snap.view;
  const running = v.phase === "running";
  const players = {
    X: predict(v.players.X, running, now - snap.at),
    O: predict(v.players.O, running, now - snap.at),
  };
  const opp: Mark = you === "X" ? "O" : "X";
  if (pickupSeed !== v.seed || v.phase === "countdown") {
    pickupSeed = v.seed;
    pickup.X = { item: null, at: -1e9 }; pickup.O = { item: null, at: -1e9 };
  }
  for (const m of ["X", "O"] as Mark[]) {
    const it = players[m].item;
    if (it && pickup[m].item !== it) pickup[m] = { item: it, at: now };
    else if (!it) pickup[m].item = null;
  }
  const color = (m: Mark) => (m === "X" ? theme.x : theme.o);

  ctx.clearRect(0, 0, W, H);
  drawProgress(ctx, players, you, theme, color);

  [you, opp].forEach((m, lane) => {
    const top = BAR_H + lane * LANE_H;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top, W, LANE_H);
    ctx.clip();
    drawLane(ctx, top, players[m], m === you, names[m], course, v.seed, theme, color(m), now, pickup[m].at);
    ctx.restore();
  });

  // Countdown / GO overlay
  const label = v.phase === "countdown" ? String(Math.max(1, Math.ceil(v.countdown - 0.4))) : running && v.time < 0.8 ? "GO!" : "";
  if (label) {
    ctx.fillStyle = theme.fg;
    ctx.globalAlpha = 0.9;
    ctx.font = "800 72px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, W / 2, H / 2 + BAR_H / 2 - 6);
    ctx.globalAlpha = 1;
  }
}

function drawProgress(ctx: CanvasRenderingContext2D, ps: Record<Mark, DinoPlayerView>, you: Mark, t: Theme, color: (m: Mark) => string) {
  const x0 = 30, x1 = W - 40, y = 20;
  ctx.fillStyle = t.lane;
  ctx.fillRect(x0, y - 3, x1 - x0, 6);
  for (const m of ["X", "O"] as Mark[]) {
    const f = Math.min(1, Math.max(0, ps[m].x / LENGTH));
    ctx.fillStyle = color(m);
    ctx.fillRect(x0, y - 3, (x1 - x0) * f, 6);
  }
  ctx.font = "16px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = t.fg;
  ctx.fillText("🏁", x1 + 14, y);
  // markers: draw the opponent first so you're always on top
  for (const m of [you === "X" ? "O" : "X", you] as Mark[]) {
    const f = Math.min(1, Math.max(0, ps[m].x / LENGTH));
    ctx.beginPath();
    ctx.arc(x0 + (x1 - x0) * f, y, m === you ? 8 : 6, 0, Math.PI * 2);
    ctx.fillStyle = color(m);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = t.card;
    ctx.stroke();
  }
}

function drawLane(
  ctx: CanvasRenderingContext2D, top: number, p: DinoPlayerView, isYou: boolean, name: string,
  course: Course, seed: number, t: Theme, color: string, now: number, pickedAt: number,
) {
  const ground = top + 150;
  ctx.fillStyle = t.lane;
  ctx.globalAlpha = isYou ? 1 : 0.7;
  ctx.fillRect(0, top, W, LANE_H);
  ctx.globalAlpha = 1;

  // clouds (slow parallax)
  ctx.fillStyle = t.cloud;
  for (let i = 0; i < 6; i++) {
    const wx = i * 260 + (seed % 97) * 3;
    const sx = ((((wx - p.x * 0.2) % (W + 160)) + (W + 160)) % (W + 160)) - 80;
    const cy = top + 22 + ((i * 37 + seed) % 40);
    ctx.fillRect(sx, cy, 46, 8);
    ctx.fillRect(sx + 8, cy - 6, 28, 6);
  }

  // ground line + scrolling specks
  ctx.fillStyle = t.muted;
  ctx.fillRect(0, ground + 1, W, 2);
  const first = Math.floor((p.x - DINO_X) / 37);
  for (let k = 0; k < W / 37 + 2; k++) {
    const wx = (first + k) * 37;
    const hsh = Math.abs(Math.imul(first + k, 2654435761)) >>> 0;
    ctx.fillRect(DINO_X + (wx - p.x), ground + 7 + (hsh % 8), 5 + (hsh % 11), 2);
  }

  // finish line
  const fx = DINO_X + (LENGTH - p.x);
  if (fx > -30 && fx < W + 10) {
    for (let i = 0; i < 10; i++) for (let j = 0; j < 2; j++) {
      ctx.fillStyle = (i + j) % 2 ? t.fg : t.card;
      ctx.fillRect(fx + j * 9, ground - 90 + i * 9, 9, 9);
    }
    ctx.fillStyle = t.fg;
    ctx.font = "700 12px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("FINISH", fx + 9, ground - 98);
  }

  // ground-level hazards first (mud and pits are drawn "into" the ground)
  for (const o of course.obstacles) {
    const sx = DINO_X + (o.x - p.x);
    if (sx > W + 10) break;
    if (sx + o.w < -10) continue;
    if (o.kind === "mud") drawMud(ctx, sx, ground, o, now);
    else if (o.kind === "pit") drawPit(ctx, sx, ground, top, o, t);
  }
  // standing obstacles
  for (const o of course.obstacles) {
    const sx = DINO_X + (o.x - p.x);
    if (sx > W + 10) break;
    if (sx + o.w < -10) continue;
    if (o.kind === "cactus") drawCactus(ctx, sx, ground, o, t.cactus);
    else if (o.kind === "bird") drawBird(ctx, sx, ground - o.bottom - o.h, now, t);
    else if (o.kind === "beam") drawBeam(ctx, sx, ground, top, o, t);
  }
  // hazards the opponent dropped in this lane: same shape as cacti but red, with a warning sign
  for (const d of p.drops) {
    const sx = DINO_X + (d.x - p.x);
    if (sx > W + 10 || sx + d.w < -10) continue;
    drawCactus(ctx, sx, ground, { kind: "cactus", x: d.x, w: d.w, h: d.h, bottom: 0 }, t.danger);
    if (sx > DINO_X + 60) {
      ctx.fillStyle = t.danger;
      ctx.font = "700 18px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("⚠", sx + 10, ground - d.h - 8);
    }
  }
  // item boxes (hidden once this runner has taken them)
  course.boxes.forEach((b, i) => {
    const sx = DINO_X + (b.x - p.x);
    if (sx > W + 10 || sx + BOX_SIZE < -10 || p.taken.includes(i)) return;
    // Dimmed while your hands are full: you can't take it until you've used your item.
    const blocked = !!p.item;
    ctx.globalAlpha = blocked ? 0.4 : 1;
    drawBox(ctx, sx, ground - b.bottom - BOX_SIZE + Math.sin(now / 220 + i) * 3);
    ctx.globalAlpha = 1;
    if (blocked && isYou && sx > DINO_X - 40 && sx < DINO_X + 110 && Math.floor(now / 250) % 2) {
      ctx.fillStyle = t.danger;
      ctx.font = "800 12px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Hands full! Press E", sx + BOX_SIZE / 2, ground - b.bottom - BOX_SIZE - 8);
    }
  });

  // pick-up pop-up: "+ TURBO!" floats up from the dino
  const age = now - pickedAt;
  if (p.item && age >= 0 && age < 1500) {
    const turbo = p.item === "turbo";
    ctx.globalAlpha = 1 - age / 1500;
    ctx.fillStyle = turbo ? GOLD : t.danger;
    ctx.font = "800 18px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(turbo ? "+ ⚡ TURBO! (E)" : "+ 💣 SABOTAGE! (E)", DINO_X + 22, ground - DINO_H - 34 - (age / 1500) * 34);
    ctx.globalAlpha = 1;
  }

  if (p.boost > 0) drawFlames(ctx, DINO_X, ground - p.y, now);
  drawDino(ctx, DINO_X, ground, p, color, t, now);

  // label
  ctx.font = "700 13px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = color;
  ctx.fillText(`${name}${isYou ? " (you)" : ""}`, 10, top + 18);
  if (p.hits) {
    ctx.fillStyle = t.muted;
    ctx.fillText(`💥 ${p.hits}`, 10, top + 36);
  }
  // held item (shown for both runners: knowing the other player has a sabotage adds tension)
  if (p.item) {
    ctx.textAlign = "right";
    ctx.font = "800 15px system-ui, sans-serif";
    ctx.fillStyle = p.item === "turbo" ? GOLD : t.danger;
    ctx.fillText(p.item === "turbo" ? "⚡ TURBO" : "💣 SABOTAGE", W - 10, top + 20);
    if (isYou) { ctx.font = "600 11px system-ui, sans-serif"; ctx.fillStyle = t.muted; ctx.fillText("press E / ITEM", W - 10, top + 36); }
  } else if (p.boost > 0) {
    ctx.textAlign = "right";
    ctx.font = "800 15px system-ui, sans-serif";
    ctx.fillStyle = GOLD;
    ctx.fillText(`⚡ ${p.boost.toFixed(1)}s`, W - 10, top + 20);
  }
  if (p.stun > 0) {
    ctx.fillStyle = t.fg;
    ctx.textAlign = "center";
    ctx.font = "700 14px system-ui, sans-serif";
    ctx.fillText("Ouch!", DINO_X + 22, ground - DINO_H - 22);
  }
}

function drawCactus(ctx: CanvasRenderingContext2D, sx: number, ground: number, o: Obstacle, fill: string) {
  ctx.fillStyle = fill;
  const trunk = Math.max(8, Math.round(o.w * 0.5));
  const tx = sx + (o.w - trunk) / 2;
  ctx.fillRect(tx, ground - o.h, trunk, o.h);
  if (o.h > 38) {
    const ay = ground - o.h * 0.62;
    ctx.fillRect(sx, ay, tx - sx + 2, 5); // left arm
    ctx.fillRect(sx, ay - 9, 5, 14);
    ctx.fillRect(tx + trunk - 2, ay - 8, sx + o.w - (tx + trunk) + 2, 5); // right arm
    ctx.fillRect(sx + o.w - 5, ay - 16, 5, 13);
  }
}

function drawMud(ctx: CanvasRenderingContext2D, sx: number, ground: number, o: Obstacle, now: number) {
  ctx.fillStyle = MUD;
  ctx.fillRect(sx, ground - 3, o.w, 15);
  ctx.fillRect(sx + 6, ground - 6, o.w - 12, 4);
  ctx.fillStyle = "rgba(255,255,255,0.22)";
  for (let i = 0; i < o.w / 40; i++) { // bubbles
    const by = ground + 2 + ((now / 400 + i) % 1) * -6;
    ctx.fillRect(sx + 14 + i * 40, by + 6, 5, 3);
  }
}

function drawPit(ctx: CanvasRenderingContext2D, sx: number, ground: number, laneTop: number, o: Obstacle, t: Theme) {
  ctx.fillStyle = t.fg;
  ctx.globalAlpha = 0.9;
  ctx.fillRect(sx, ground, o.w, laneTop + LANE_H - ground);
  ctx.globalAlpha = 1;
  ctx.fillStyle = t.lane; // ragged edges
  for (let i = 0; i < 3; i++) { ctx.fillRect(sx - 2, ground + 2 + i * 9, 5, 4); ctx.fillRect(sx + o.w - 3, ground + 6 + i * 9, 5, 4); }
}

function drawBeam(ctx: CanvasRenderingContext2D, sx: number, ground: number, laneTop: number, o: Obstacle, t: Theme) {
  const top = ground - o.bottom - o.h;
  ctx.strokeStyle = t.muted; // chains holding it up
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(sx + 10, laneTop); ctx.lineTo(sx + 10, top);
  ctx.moveTo(sx + o.w - 10, laneTop); ctx.lineTo(sx + o.w - 10, top);
  ctx.stroke();
  ctx.fillStyle = t.fg;
  ctx.fillRect(sx, top, o.w, o.h);
  ctx.fillStyle = GOLD; // warning stripes
  for (let i = 0; i < o.w; i += 24) ctx.fillRect(sx + i, top + o.h - 12, 12, 12);
  ctx.fillStyle = t.card;
  ctx.font = "800 13px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("DUCK", sx + o.w / 2, top + 22);
}

function drawBox(ctx: CanvasRenderingContext2D, sx: number, top: number) {
  ctx.fillStyle = GOLD;
  ctx.fillRect(sx, top, BOX_SIZE, BOX_SIZE);
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 2;
  ctx.strokeRect(sx + 2, top + 2, BOX_SIZE - 4, BOX_SIZE - 4);
  ctx.fillStyle = "#fff";
  ctx.font = "800 24px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("?", sx + BOX_SIZE / 2, top + BOX_SIZE / 2 + 1);
  ctx.textBaseline = "alphabetic";
}

function drawFlames(ctx: CanvasRenderingContext2D, sx: number, y: number, now: number) {
  for (let i = 0; i < 4; i++) {
    const len = 18 + ((now / 40 + i * 7) % 14);
    ctx.fillStyle = i % 2 ? GOLD : "#ff6b00";
    ctx.globalAlpha = 0.85 - i * 0.12;
    ctx.fillRect(sx - len - 4, y - 14 - i * 8, len, 6);
  }
  ctx.globalAlpha = 1;
}

function drawBird(ctx: CanvasRenderingContext2D, sx: number, top: number, now: number, t: Theme) {
  ctx.fillStyle = t.fg;
  ctx.fillRect(sx + 6, top + 11, 28, 9); // body
  ctx.fillRect(sx + 32, top + 9, 14, 7); // head + beak
  ctx.fillRect(sx, top + 14, 8, 4); // tail
  ctx.beginPath();
  if (Math.floor(now / 140) % 2) { // wings up
    ctx.moveTo(sx + 12, top + 11); ctx.lineTo(sx + 24, top - 5); ctx.lineTo(sx + 31, top + 11);
  } else { // wings down
    ctx.moveTo(sx + 12, top + 20); ctx.lineTo(sx + 24, top + 34); ctx.lineTo(sx + 31, top + 20);
  }
  ctx.closePath();
  ctx.fill();
}

function drawDino(ctx: CanvasRenderingContext2D, sx: number, ground: number, p: DinoPlayerView, color: string, t: Theme, now: number) {
  const air = p.y > 1;
  const ducking = p.duck && !air;
  const frame = Math.floor(p.x / 35) % 2;
  ctx.globalAlpha = p.ghost > 0 && Math.floor(now / 90) % 2 ? 0.35 : 1;
  ctx.fillStyle = color;

  let eyeX: number, eyeY: number;
  if (ducking) {
    const dy = ground - DUCK_H;
    ctx.fillRect(sx, dy + 9, 10, 7); // tail
    ctx.fillRect(sx + 8, dy + 6, 38, 17); // body
    ctx.fillRect(sx + 38, dy + 2, 21, 14); // head
    ctx.fillRect(sx + 16, dy + 23, 7, frame ? 7 : 3); // legs
    ctx.fillRect(sx + 32, dy + 23, 7, frame ? 3 : 7);
    eyeX = sx + 52; eyeY = dy + 5;
  } else {
    const dy = ground - p.y - DINO_H;
    ctx.fillRect(sx, dy + 17, 9, 8); // tail
    ctx.fillRect(sx + 7, dy + 14, 27, 23); // body
    ctx.fillRect(sx + 22, dy, 22, 17); // head
    ctx.fillRect(sx + 32, dy + 26, 7, 4); // arm
    ctx.fillRect(sx + 11, dy + 37, 7, air || frame ? 10 : 5); // legs
    ctx.fillRect(sx + 24, dy + 37, 7, air || !frame ? 10 : 5);
    eyeX = sx + 35; eyeY = dy + 4;
  }
  // eye (an X when stunned)
  ctx.fillStyle = t.card;
  if (p.stun > 0) {
    ctx.strokeStyle = t.card;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(eyeX, eyeY); ctx.lineTo(eyeX + 5, eyeY + 5);
    ctx.moveTo(eyeX + 5, eyeY); ctx.lineTo(eyeX, eyeY + 5);
    ctx.stroke();
  } else ctx.fillRect(eyeX, eyeY, 4, 4);
  ctx.globalAlpha = 1;
}
