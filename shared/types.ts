// Types shared by server and client.
import type { TankView } from "./tanks";

export type Mark = "X" | "O";
export type Cell = Mark | null;
/** 9 cells, row-major: index = row * 3 + col */
export type Board = Cell[];

export type GameType = "tictactoe" | "snakes" | "ludo" | "dino" | "tanks";

export type RoomStatus = "waiting" | "playing" | "finished";

export interface Score {
  X: number;
  O: number;
  draws: number;
}

export interface SnlRollView {
  mark: Mark;
  die: number;
  from: number;
  landed: number;
  to: number;
  jump: "snake" | "ladder" | null;
  overshoot: boolean;
}

export interface LudoEventView {
  mark: Mark;
  die: number;
  /** token moved (0-3), or null if the roll is waiting for a choice / nothing could move */
  token: number | null;
  from: number;
  to: number;
  /** how many opponent tokens were sent back to the yard */
  captured: number;
  /** server moved the only legal token automatically */
  auto: boolean;
  noMove: boolean;
  /** a 6 gives the same player another roll */
  extraTurn: boolean;
}

/** Ludo state. Token positions use the "rel" model in shared/ludo.ts. */
export interface LudoView {
  tokens: Record<Mark, number[]>;
  /** "roll": current player must roll. "move": must choose one of `legal` for the rolled `die`. */
  phase: "roll" | "move";
  die: number | null;
  legal: number[];
  lastEvent: LudoEventView | null;
}

export interface DinoPlayerView {
  x: number; // distance run (world units)
  y: number; // height above ground
  vy: number;
  speed: number; // base speed (ramps up with clean running)
  vx: number; // actual speed this instant (turbo / mud / stun applied) — used by clients to smooth motion
  duck: boolean;
  stun: number; // seconds left frozen after a crash
  ghost: number; // seconds left invulnerable/blinking
  hits: number; // crashes so far
  item: "turbo" | "sabotage" | null; // held item (use with the item key/button)
  boost: number; // seconds of turbo left
  drops: Array<{ x: number; w: number; h: number }>; // cacti the opponent dropped in this runner's lane
  taken: number[]; // indices of item boxes this runner already picked up
}

/** Dino Race snapshot. The obstacle course is rebuilt from `seed` (see shared/dino.ts). */
export interface DinoView {
  seed: number;
  phase: "countdown" | "running" | "done";
  countdown: number;
  time: number;
  players: Record<Mark, DinoPlayerView>;
}

export interface PendingRequestView {
  name: string;
  expiresAt: number; // epoch ms
}

/** Snapshot of a room as seen by ONE player. The server pushes this on every change. */
export interface RoomView {
  code: string;
  gameType: GameType;
  status: RoomStatus;
  you: { mark: Mark; name: string; isHost: boolean };
  /** null until a guest has been accepted */
  opponent: { name: string; connected: boolean; graceEndsAt: number | null } | null;
  /** Tic-tac-toe board (all empty for other games) */
  board: Board;
  turn: Mark;
  winner: Mark | "draw" | null;
  winLine: [number, number, number] | null;
  score: Score;
  rematch: { you: boolean; opponent: boolean };
  /** Snakes & Ladders state; null for other games. Players are identified by mark (X = host). */
  snl: { pos: Record<Mark, number>; lastRoll: SnlRollView | null } | null;
  /** Ludo state; null for other games. */
  ludo: LudoView | null;
  /** Dino Race state; null for other games. */
  dino: DinoView | null;
  /** Tank Duel state; null for other games. */
  tanks: TankView | null;
  /** Only present for the host while a join request is waiting for a decision */
  pendingRequest: PendingRequestView | null;
}

export type ErrorCode =
  | "ROOM_NOT_FOUND"
  | "ROOM_FULL"
  | "ROOM_BUSY"
  | "RATE_LIMITED"
  | "INVALID_REQUEST"
  | "NOT_IN_ROOM"
  | "NOT_HOST"
  | "BAD_TOKEN"
  | "NOT_YOUR_TURN"
  | "CELL_TAKEN"
  | "OUT_OF_RANGE"
  | "GAME_OVER"
  | "GAME_NOT_STARTED";

export type Ack<T = {}> = ({ ok: true } & T) | { ok: false; error: ErrorCode; message: string };
