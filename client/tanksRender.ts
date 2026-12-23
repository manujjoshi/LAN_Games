// Tank Duel: replays server-simulated shots and draws the battlefield on a canvas.
// The server is authoritative: a shot arrives as recorded paths + blasts, and this file only plays it back.
import {
  BARREL, H, PIVOT_RISE, STEP, W, WEAPON_BY_ID, applyBlast, groundAt,
  type ShotResult, type TankLive, type TankView,
} from "../shared/tanks";
import type { Mark } from "../shared/types";

export const WIDTH = W;
export const HEIGHT = H;
/** Time the scene lingers after the last blast before handing control back (s). */
const SETTLE = 0.95; // must be >= the server pause (SHOT_PAUSE_MS) so a re-enabled Fire button is never early

const COLORS: Record<Mark, { body: string; dark: string; light: string }> = {
  X: { body: "#e8590c", dark: "#9c3b05", light: "#ffa46b" },
  O: { body: "#1c7ed6", dark: "#114e87", light: "#7dbcf3" },
};

interface Fx {
  kind: "boom" | "dirt" | "text";
  x: number; y: number; r: number;
  t0: number; life: number;
  text?: string; color?: string;
  parts?: Array<{ a: number; s: number }>;
}

export interface Scene {
  ready: boolean;
  terrain: number[];
  x: Record<Mark, number>;
  angle: Record<Mark, number>;
  power: Record<Mark, number>;
  tankY: Record<Mark, number>;
  shown: Record<Mark, number>;
  seen: number;
  anim: { shot: ShotResult; start: number; next: number; final: TankView } | null;
  fx: Fx[];
  shakeAt: number;
  shakeMag: number;
  last: number;
}

export const newScene = (): Scene => ({
  ready: false, terrain: [], x: { X: 0, O: 0 }, angle: { X: 55, O: 125 }, power: { X: 50, O: 50 },
  tankY: { X: 300, O: 300 }, shown: { X: 0, O: 0 }, seen: 0, anim: null, fx: [], shakeAt: -1e9, shakeMag: 0, last: 0,
});

/** True while a shot is being replayed. */
export const isAnimating = (sc: Scene) => !!sc.anim;

function snap(sc: Scene, v: TankView) {
  sc.terrain = v.terrain.slice();
  sc.x = { ...v.x };
  sc.angle = { ...v.angle };
  sc.power = { ...v.power };
  sc.shown = { ...v.points };
  sc.tankY = { X: groundAt(sc.terrain, v.x.X), O: groundAt(sc.terrain, v.x.O) };
}

/**
 * Bring the scene in line with a fresh server snapshot. A shot we haven't shown yet starts a replay on top of
 * the terrain we're already displaying; `me` keeps the local player's own aim from being overwritten.
 */
export function syncScene(sc: Scene, v: TankView, me: Mark, now: number) {
  const shotId = v.shot?.id ?? 0;
  if (!sc.ready || shotId < sc.seen) { // first view, or a brand-new match (rematch)
    sc.anim = null; sc.fx = [];
    snap(sc, v);
    sc.seen = shotId;
    sc.ready = true;
    return;
  }
  if (v.shot && shotId > sc.seen) {
    if (sc.anim) finish(sc); // a newer shot arrived before the last replay ended
    sc.anim = { shot: v.shot, start: now, next: 0, final: v };
    sc.seen = shotId;
    sc.shown = { X: v.points.X - v.shot.gain.X, O: v.points.O - v.shot.gain.O };
    sc.angle[v.shot.shooter] = v.shot.angle;
    sc.power[v.shot.shooter] = v.shot.power;
    sc.x = { ...v.x };
    return;
  }
  if (sc.anim) { sc.anim.final = v; return; }
  const opp: Mark = me === "X" ? "O" : "X";
  sc.terrain = v.terrain.slice();
  sc.x = { ...v.x };
  sc.angle[opp] = v.angle[opp];
  sc.power[opp] = v.power[opp];
  sc.shown = { ...v.points };
}

/** Positions and aim while someone lines up a shot (ignored mid-replay; the final view fixes everything). */
export function applyLive(sc: Scene, l: TankLive, me: Mark) {
  if (!sc.ready || sc.anim) return;
  const opp: Mark = me === "X" ? "O" : "X";
  sc.x = { ...l.x };
  sc.angle[opp] = l.angle[opp];
  sc.power[opp] = l.power[opp];
}

function finish(sc: Scene) {
  const a = sc.anim;
  if (!a) return;
  sc.anim = null;
  sc.terrain = a.final.terrain.slice();
  sc.x = { ...a.final.x };
  sc.shown = { ...a.final.points };
}

/** Advance the replay. Returns true on the frame the replay ends (the caller re-renders its controls). */
export function stepScene(sc: Scene, now: number): boolean {
  const dt = Math.min(0.1, Math.max(0, (now - sc.last) / 1000));
  sc.last = now;
  const a = sc.anim;
  let done = false;
  if (a) {
    const t = (now - a.start) / 1000;
    while (a.next < a.shot.blasts.length && a.shot.blasts[a.next].t <= t) {
      const b = a.shot.blasts[a.next++];
      applyBlast(sc.terrain, b);
      sc.fx.push({
        kind: b.kind === "dirt" ? "dirt" : "boom", x: b.x, y: b.y, r: b.r, t0: now, life: b.kind === "dirt" ? 600 : 650,
        parts: Array.from({ length: 10 }, () => ({ a: Math.random() * Math.PI * 2, s: 0.4 + Math.random() * 0.9 })),
      });
      if (b.kind === "blast" && b.r >= 40) { sc.shakeAt = now; sc.shakeMag = Math.min(9, b.r / 9); }
      for (const [i, m] of (["X", "O"] as Mark[]).entries()) {
        if (b.gain[i] > 0) {
          sc.shown[m] += b.gain[i];
          sc.fx.push({ kind: "text", x: sc.x[m === "X" ? "O" : "X"], y: sc.tankY[m === "X" ? "O" : "X"] - 40, r: 0, t0: now, life: 1400, text: `+${b.gain[i]}`, color: COLORS[m].light });
        }
      }
    }
    if (t >= a.shot.duration + SETTLE) { finish(sc); done = true; }
  }
  // tanks settle onto the (new) ground
  for (const m of ["X", "O"] as Mark[]) {
    const target = groundAt(sc.terrain, sc.x[m]);
    const diff = target - sc.tankY[m];
    const step = 240 * dt;
    sc.tankY[m] = Math.abs(diff) <= step ? target : sc.tankY[m] + Math.sign(diff) * step;
  }
  sc.fx = sc.fx.filter((f) => now - f.t0 < f.life);
  return done;
}

export interface DrawInfo {
  me: Mark;
  turn: Mark;
  names: Record<Mark, string>;
  myTurn: boolean; // controls are live for the local player
  shots: number;
  rounds: number;
  over: boolean;
}

export function drawScene(ctx: CanvasRenderingContext2D, sc: Scene, info: DrawInfo, now: number) {
  if (!sc.ready) return;
  ctx.save();
  const shakeAge = (now - sc.shakeAt) / 1000;
  if (shakeAge < 0.35) {
    const k = sc.shakeMag * (1 - shakeAge / 0.35);
    ctx.translate((Math.random() - 0.5) * k, (Math.random() - 0.5) * k);
  }
  sky(ctx, now);
  terrain(ctx, sc.terrain);
  for (const m of ["X", "O"] as Mark[]) tank(ctx, sc, m, info, now);
  shell(ctx, sc, now);
  effects(ctx, sc, now);
  ctx.restore();
  hud(ctx, sc, info, now);
}

function sky(ctx: CanvasRenderingContext2D, now: number) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#4a90e2");
  g.addColorStop(0.6, "#bfe0fb");
  g.addColorStop(1, "#f3f9ff");
  ctx.fillStyle = g;
  ctx.fillRect(-20, -20, W + 40, H + 40);
  // sun
  ctx.fillStyle = "rgba(255, 244, 190, 0.9)";
  ctx.beginPath(); ctx.arc(760, 90, 34, 0, Math.PI * 2); ctx.fill();
  // clouds drift slowly
  ctx.fillStyle = "rgba(255,255,255,0.8)";
  for (let k = 0; k < 4; k++) {
    const cx = ((now / 70 + k * 260) % (W + 200)) - 100, cy = 60 + k * 34 + (k % 2) * 20;
    ctx.beginPath();
    ctx.arc(cx, cy, 16, 0, Math.PI * 2); ctx.arc(cx + 18, cy - 8, 20, 0, Math.PI * 2); ctx.arc(cx + 40, cy, 15, 0, Math.PI * 2);
    ctx.fill();
  }
  // distant hills
  ctx.fillStyle = "rgba(94, 133, 170, 0.45)";
  ctx.beginPath(); ctx.moveTo(-20, H);
  for (let x = -20; x <= W + 20; x += 20) ctx.lineTo(x, 300 + Math.sin(x / 90) * 26 + Math.sin(x / 41) * 9);
  ctx.lineTo(W + 20, H); ctx.closePath(); ctx.fill();
}

function terrain(ctx: CanvasRenderingContext2D, T: number[]) {
  const g = ctx.createLinearGradient(0, 180, 0, H);
  g.addColorStop(0, "#9a6a37");
  g.addColorStop(1, "#46301a");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(-20, H + 20); ctx.lineTo(-20, T[0]);
  for (let x = 0; x < T.length; x++) ctx.lineTo(x, T[x]);
  ctx.lineTo(W + 20, T[T.length - 1]); ctx.lineTo(W + 20, H + 20); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "#5cc04a"; ctx.lineWidth = 4; ctx.lineJoin = "round";
  ctx.beginPath(); ctx.moveTo(0, T[0]);
  for (let x = 1; x < T.length; x++) ctx.lineTo(x, T[x]);
  ctx.stroke();
  ctx.strokeStyle = "rgba(255,255,255,0.18)"; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(0, T[0] - 2);
  for (let x = 1; x < T.length; x++) ctx.lineTo(x, T[x] - 2);
  ctx.stroke();
}

function tank(ctx: CanvasRenderingContext2D, sc: Scene, m: Mark, info: DrawInfo, now: number) {
  const x = sc.x[m], gy = sc.tankY[m], c = COLORS[m];
  const tilt = Math.atan2(groundAt(sc.terrain, x + 9) - groundAt(sc.terrain, x - 9), 18);
  ctx.save();
  ctx.translate(x, gy);
  ctx.rotate(tilt);
  ctx.fillStyle = "#262626"; // treads
  ctx.fillRect(-16, -6, 32, 8);
  ctx.fillStyle = "#555";
  for (const wx of [-11, 0, 11]) { ctx.beginPath(); ctx.arc(wx, -2, 3.4, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = c.body; // hull
  ctx.beginPath(); ctx.moveTo(-14, -6); ctx.lineTo(-9, -14); ctx.lineTo(9, -14); ctx.lineTo(14, -6); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = c.dark; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.restore();

  // barrel, in world space so the angle means the same thing on both screens
  const a = (sc.angle[m] * Math.PI) / 180;
  const px = x, py = gy - PIVOT_RISE, dx = Math.cos(a), dy = -Math.sin(a);
  ctx.strokeStyle = c.dark; ctx.lineWidth = 6; ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + dx * BARREL, py + dy * BARREL); ctx.stroke();
  ctx.strokeStyle = c.body; ctx.lineWidth = 3.5;
  ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + dx * BARREL, py + dy * BARREL); ctx.stroke();
  ctx.fillStyle = c.light; // dome
  ctx.beginPath(); ctx.arc(px, py, 7, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = c.dark; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.lineCap = "butt";

  // aim guide: a dotted line whose length follows the power setting
  const mine = m === info.me;
  if (!sc.anim && !info.over && m === info.turn) {
    ctx.save();
    ctx.setLineDash([3, 5]);
    ctx.strokeStyle = mine ? "rgba(20,30,50,0.7)" : "rgba(20,30,50,0.35)";
    ctx.lineWidth = 2;
    const len = BARREL + 8 + sc.power[m] * 1.6;
    ctx.beginPath(); ctx.moveTo(px + dx * BARREL, py + dy * BARREL); ctx.lineTo(px + dx * len, py + dy * len); ctx.stroke();
    ctx.restore();
    ctx.fillStyle = c.body; // bouncing marker
    const by = gy - 54 + Math.sin(now / 180) * 3;
    ctx.beginPath(); ctx.moveTo(x - 6, by - 7); ctx.lineTo(x + 6, by - 7); ctx.lineTo(x, by); ctx.closePath(); ctx.fill();
  }
  ctx.font = "600 12px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillStyle = "rgba(15,25,45,0.85)";
  ctx.fillText(mine ? "YOU" : info.names[m], x, gy - 62);
}

function shell(ctx: CanvasRenderingContext2D, sc: Scene, now: number) {
  const a = sc.anim;
  if (!a) return;
  const t = (now - a.start) / 1000;
  for (const p of a.shot.paths) {
    const n = p.pts.length / 2;
    const u = (t - p.t0) / STEP;
    if (u < 0 || u > n - 1) continue;
    const at = (f: number): [number, number] => {
      const i = Math.min(n - 2, Math.max(0, Math.floor(f))), k = f - i;
      return [p.pts[i * 2] * (1 - k) + p.pts[i * 2 + 2] * k, p.pts[i * 2 + 1] * (1 - k) + p.pts[i * 2 + 3] * k];
    };
    if (n < 2) continue;
    // fading trail
    ctx.lineCap = "round";
    for (let k = 8; k >= 1; k--) {
      const f0 = Math.max(0, u - k * 0.45), f1 = Math.max(0, u - (k - 1) * 0.45);
      const [x0, y0] = at(f0), [x1, y1] = at(f1);
      ctx.strokeStyle = `rgba(255, 236, 170, ${(0.5 * (9 - k)) / 9})`;
      ctx.lineWidth = 1 + (9 - k) * 0.3;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    }
    ctx.lineCap = "butt";
    const [hx, hy] = at(u);
    ctx.fillStyle = p.roll ? "#444" : "#2a2a2a";
    ctx.beginPath(); ctx.arc(hx, hy, p.roll ? 6 : 3.6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.8)";
    ctx.beginPath(); ctx.arc(hx - 1, hy - 1, 1.2, 0, Math.PI * 2); ctx.fill();
  }
}

function effects(ctx: CanvasRenderingContext2D, sc: Scene, now: number) {
  for (const f of sc.fx) {
    const k = (now - f.t0) / f.life;
    if (f.kind === "text") {
      ctx.font = "800 20px system-ui, sans-serif"; ctx.textAlign = "center";
      ctx.fillStyle = `rgba(0,0,0,${0.55 * (1 - k)})`; ctx.fillText(f.text ?? "", f.x + 1, f.y - k * 34 + 1);
      ctx.globalAlpha = Math.max(0, 1 - k * k);
      ctx.fillStyle = f.color ?? "#fff"; ctx.fillText(f.text ?? "", f.x, f.y - k * 34);
      ctx.globalAlpha = 1;
      continue;
    }
    const ease = 1 - (1 - Math.min(1, k * 2.2)) ** 3;
    const R = f.r * (0.4 + 0.75 * ease);
    if (f.kind === "boom") {
      const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, R);
      g.addColorStop(0, `rgba(255, 252, 220, ${1 - k})`);
      g.addColorStop(0.35, `rgba(255, 190, 60, ${0.95 * (1 - k)})`);
      g.addColorStop(0.75, `rgba(230, 80, 20, ${0.6 * (1 - k)})`);
      g.addColorStop(1, "rgba(80, 30, 10, 0)");
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(f.x, f.y, R, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.fillStyle = `rgba(150, 105, 60, ${0.55 * (1 - k)})`;
      ctx.beginPath(); ctx.arc(f.x, f.y, R * 0.8, 0, Math.PI * 2); ctx.fill();
    }
    // debris
    ctx.fillStyle = f.kind === "boom" ? `rgba(70, 45, 25, ${1 - k})` : `rgba(120, 85, 50, ${1 - k})`;
    for (const p of f.parts ?? []) {
      const d = f.r * (0.3 + p.s * ease), px = f.x + Math.cos(p.a) * d, py = f.y + Math.sin(p.a) * d + k * k * 40;
      ctx.fillRect(px - 1.5, py - 1.5, 3, 3);
    }
  }
}

function hud(ctx: CanvasRenderingContext2D, sc: Scene, info: DrawInfo, now: number) {
  ctx.fillStyle = "rgba(15, 22, 40, 0.72)";
  ctx.fillRect(0, 0, W, 38);
  ctx.textBaseline = "middle";
  const side = (m: Mark, x: number, align: CanvasTextAlign) => {
    ctx.textAlign = align;
    ctx.fillStyle = COLORS[m].light;
    ctx.font = "700 15px system-ui, sans-serif";
    const label = m === info.me ? `${info.names[m]} (you)` : info.names[m];
    ctx.fillText(label, x, 13);
    ctx.fillStyle = "#fff";
    ctx.font = "800 20px system-ui, sans-serif";
    ctx.fillText(String(sc.shown[m]), x, 29);
  };
  side("X", 12, "left");
  side("O", W - 12, "right");
  ctx.textAlign = "center";
  ctx.fillStyle = "#dbe4f5";
  ctx.font = "600 13px system-ui, sans-serif";
  const turnNo = Math.min(info.rounds, Math.floor(info.shots / 2) + 1);
  ctx.fillText(info.over ? "Final score" : `Round ${turnNo} of ${info.rounds}`, W / 2, 19);
  ctx.textBaseline = "alphabetic";

  const a = sc.anim;
  if (a) {
    const age = (now - a.start) / 1000;
    const w = WEAPON_BY_ID[a.shot.weapon];
    ctx.globalAlpha = Math.max(0, Math.min(1, 2.2 - age));
    ctx.font = "800 22px system-ui, sans-serif"; ctx.textAlign = "center";
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillText(`${info.names[a.shot.shooter]} fires ${w?.name ?? "…"}!`, W / 2 + 1, 68);
    ctx.fillStyle = "#fff";
    ctx.fillText(`${info.names[a.shot.shooter]} fires ${w?.name ?? "…"}!`, W / 2, 67);
    ctx.globalAlpha = 1;
  }
}
