// Tank Duel rules (pure; the room manager owns the clock and the sockets).
// Ten shots each, same ten weapons for both players, one use per weapon, points for damage dealt.
import type { ErrorCode, Mark } from "../shared/types";
import {
  MIN_GAP, MOVE_FUEL, MOVE_STEP, ROUNDS, SPAWN_X, W, WEAPONS, WEAPON_BY_ID, groundAt, makeTerrain, simulateShot,
  type ShotResult, type TankLive, type TankView,
} from "../shared/tanks";

export interface TankState {
  terrain: number[];
  x: Record<Mark, number>;
  angle: Record<Mark, number>;
  power: Record<Mark, number>;
  fuel: number;
  phase: "draft" | "battle";
  picks: Record<Mark, string[]>;
  pickTurn: Mark;
  first: Mark;
  used: Record<Mark, string[]>;
  shots: number;
  points: Record<Mark, number>;
  turn: Mark;
  shot: ShotResult | null;
  shotId: number;
  /** epoch ms before which nobody may act (the last shot is still being shown) */
  busyUntil: number;
  winner: Mark | "draw" | null;
}

type Fail = { ok: false; error: ErrorCode; message: string };
const fail = (error: ErrorCode, message: string): Fail => ({ ok: false, error, message });
const other = (m: Mark): Mark => (m === "X" ? "O" : "X");
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Lets the replay finish on every screen before the next player may act. */
export const SHOT_PAUSE_MS = 900;

export function newTanks(seed: number, first: Mark): TankState {
  return {
    terrain: makeTerrain(seed),
    x: { ...SPAWN_X },
    angle: { X: 55, O: 125 },
    power: { X: 55, O: 55 },
    fuel: MOVE_FUEL,
    phase: "draft",
    picks: { X: [], O: [] },
    pickTurn: other(first), // the player who shoots second drafts first
    first,
    used: { X: [], O: [] },
    shots: 0,
    points: { X: 0, O: 0 },
    turn: first,
    shot: null,
    shotId: 0,
    busyUntil: 0,
    winner: null,
  };
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

export function fire(s: TankState, mark: Mark, p: { weapon?: unknown; angle?: unknown; power?: unknown }, nowMs: number):
  { ok: true; state: TankState } | Fail {
  if (s.winner) return fail("GAME_OVER", "The game is over.");
  if (s.phase !== "battle") return fail("INVALID_REQUEST", "Finish the weapon draft first.");
  if (s.turn !== mark) return fail("NOT_YOUR_TURN", "It's not your turn.");
  if (nowMs < s.busyUntil) return fail("INVALID_REQUEST", "Wait for the shot to finish.");
  if (typeof p.weapon !== "string" || !s.picks[mark].includes(p.weapon)) return fail("INVALID_REQUEST", "That weapon isn't in your arsenal.");
  if (s.used[mark].includes(p.weapon)) return fail("INVALID_REQUEST", "You already used that weapon.");
  if (!finite(p.angle) || !finite(p.power)) return fail("INVALID_REQUEST", "Invalid aim.");

  const angle = Math.round(clamp(p.angle, 0, 180));
  const power = Math.round(clamp(p.power, 5, 100));
  const w = WEAPON_BY_ID[p.weapon];
  const { result, terrain } = simulateShot(s.terrain, s.x, mark, w, angle, power);

  const shotId = s.shotId + 1;
  const points = { X: s.points.X + result.gain.X, O: s.points.O + result.gain.O };
  const shots = s.shots + 1;
  const done = shots >= ROUNDS * 2;
  const next: TankState = {
    ...s,
    terrain,
    angle: { ...s.angle, [mark]: angle },
    power: { ...s.power, [mark]: power },
    used: { ...s.used, [mark]: [...s.used[mark], w.id] },
    points,
    shots,
    shot: { ...result, id: shotId },
    shotId,
    turn: other(mark),
    fuel: MOVE_FUEL,
    busyUntil: nowMs + Math.round(result.duration * 1000) + SHOT_PAUSE_MS,
    winner: done ? (points.X === points.O ? "draw" : points.X > points.O ? "X" : "O") : null,
  };
  return { ok: true, state: next };
}

/**
 * Draft one weapon. Players alternate until each has ROUNDS weapons, then the battle starts.
 * "random" deals ALL remaining weapons out to both players at once and starts the battle.
 */
export function pick(s: TankState, mark: Mark, weapon: unknown, rnd: () => number = Math.random): { ok: true; state: TankState } | Fail {
  if (s.phase !== "draft") return fail("INVALID_REQUEST", "The draft is over.");
  if (s.pickTurn !== mark) return fail("NOT_YOUR_TURN", "It's not your pick.");
  const taken = new Set([...s.picks.X, ...s.picks.O]);
  if (weapon === "random") {
    const free = WEAPONS.map((w) => w.id).filter((id) => !taken.has(id));
    for (let i = free.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [free[i], free[j]] = [free[j], free[i]];
    }
    const needX = ROUNDS - s.picks.X.length, needO = ROUNDS - s.picks.O.length;
    if (free.length < needX + needO) return fail("INVALID_REQUEST", "Not enough weapons left.");
    const picks = { X: [...s.picks.X, ...free.slice(0, needX)], O: [...s.picks.O, ...free.slice(needX, needX + needO)] };
    return { ok: true, state: { ...s, picks, pickTurn: other(mark), phase: "battle", turn: s.first } };
  }
  const id = weapon;
  if (typeof id !== "string" || !WEAPON_BY_ID[id]) return fail("INVALID_REQUEST", "Unknown weapon.");
  if (taken.has(id)) return fail("INVALID_REQUEST", "That weapon has already been taken.");
  const picks = { ...s.picks, [mark]: [...s.picks[mark], id] };
  const done = picks.X.length >= ROUNDS && picks.O.length >= ROUNDS;
  return { ok: true, state: { ...s, picks, pickTurn: other(mark), phase: done ? "battle" : "draft", turn: s.first } };
}

/** One drive step. Returns false when nothing changed (no fuel, a cliff, the other tank, the edge). */
export function move(s: TankState, mark: Mark, dir: unknown, nowMs: number): boolean {
  if (s.phase !== "battle" || s.winner || s.turn !== mark || nowMs < s.busyUntil) return false;
  if (dir !== 1 && dir !== -1) return false;
  if (s.fuel < MOVE_STEP) return false;
  const x = s.x[mark], nx = x + dir * MOVE_STEP;
  if (nx < 14 || nx > W - 14) return false;
  if (Math.abs(nx - s.x[other(mark)]) < MIN_GAP) return false;
  if (Math.abs(groundAt(s.terrain, nx) - groundAt(s.terrain, x)) > 7) return false; // too steep to climb
  s.x[mark] = nx;
  s.fuel -= MOVE_STEP;
  return true;
}

/** The player lining up a shot; the opponent sees the barrel move. */
export function aim(s: TankState, mark: Mark, angle: unknown, power: unknown, nowMs: number): boolean {
  if (s.phase !== "battle" || s.winner || s.turn !== mark || nowMs < s.busyUntil) return false;
  if (!finite(angle) || !finite(power)) return false;
  s.angle[mark] = Math.round(clamp(angle, 0, 180));
  s.power[mark] = Math.round(clamp(power, 5, 100));
  return true;
}

export function tankLive(s: TankState): TankLive {
  return { x: { ...s.x }, angle: { ...s.angle }, power: { ...s.power }, fuel: s.fuel };
}

export function tankView(s: TankState): TankView {
  return {
    ...tankLive(s),
    terrain: s.terrain.slice(),
    phase: s.phase,
    pool: WEAPONS.map((w) => w.id),
    picks: { X: s.picks.X.slice(), O: s.picks.O.slice() },
    pickTurn: s.pickTurn,
    picksEach: ROUNDS,
    used: { X: s.used.X.slice(), O: s.used.O.slice() },
    shots: s.shots,
    rounds: ROUNDS,
    points: { ...s.points },
    shot: s.shot,
    turn: s.turn,
  };
}
