// Socket.IO event names and typed payloads (see README for the table).
import type { Ack, DinoView, ErrorCode, GameType, RoomView } from "./types";
import type { TankLive } from "./tanks";

export interface CreateResult {
  code: string;
  token: string;
  joinUrl: string;
  view: RoomView;
}
export interface OpenRoom {
  code: string;
  game: GameType;
  hostName: string;
  /** someone is already asking to join; try again in a moment */
  busy: boolean;
}
export interface PeekResult {
  game: GameType;
  hostName: string;
  full: boolean;
}
export interface JoinResult {
  /** The room's game, so the joiner sees it straight away. */
  game: GameType;
  /** Returned immediately: the request is now waiting on the host. */
  code: string;
}
export type JoinOutcome =
  | { status: "accepted"; token: string; view: RoomView }
  | { status: "declined" }
  | { status: "expired" };

/** Client -> Server */
export interface ClientToServerEvents {
  "room:create": (p: { name?: string; game?: GameType }, ack: (r: Ack<CreateResult>) => void) => void;
  "room:join": (p: { code: string; name?: string }, ack: (r: Ack<JoinResult>) => void) => void;
  /** Look up which game a code is for (and who hosts it), so the joiner's screen can show/lock the host's game. */
  "room:peek": (p: { code: string }, ack: (r: Ack<PeekResult>) => void) => void;
  /** Games waiting for a second player, so everyone can use ONE shared link and just tap a game. */
  "room:list": (ack: (r: Ack<{ rooms: OpenRoom[] }>) => void) => void;
  "room:resume": (p: { code: string; token: string }, ack: (r: Ack<{ view: RoomView; joinUrl: string }>) => void) => void;
  "room:leave": () => void;
  "join:decide": (p: { accept: boolean }, ack?: (r: Ack) => void) => void;
  "game:move": (p: { cell: number }, ack?: (r: Ack) => void) => void;
  "game:roll": (ack?: (r: Ack) => void) => void;
  "game:pick": (p: { token: number }, ack?: (r: Ack) => void) => void;
  "game:rematch": (ack?: (r: Ack) => void) => void;
  /** Dino Race: jump pressed */
  "dino:jump": () => void;
  /** Dino Race: use the held item (turbo or sabotage) */
  "dino:item": () => void;
  /** Dino Race: duck key/button held (true) or released (false) */
  "dino:duck": (p: { down: boolean }) => void;
  /** Tank Duel: draft a weapon ("random" lets the server choose) */
  "tank:pick": (p: { weapon: string }, ack?: (r: Ack) => void) => void;
  /** Tank Duel: fire the chosen weapon */
  "tank:fire": (p: { weapon: string; angle: number; power: number }, ack?: (r: Ack) => void) => void;
  /** Tank Duel: drive one step left (-1) or right (1) */
  "tank:move": (p: { dir: number }) => void;
  /** Tank Duel: show my current aim to the opponent while I line up a shot */
  "tank:aim": (p: { angle: number; power: number }) => void;
}

/** Server -> Client */
export interface ServerToClientEvents {
  "game:state": (view: RoomView) => void;
  /** Dino Race: lightweight real-time snapshot (~30/s) */
  "dino:tick": (snap: DinoView) => void;
  /** Tank Duel: positions and aim while someone is lining up a shot */
  "tank:live": (l: TankLive) => void;
  "join:outcome": (o: JoinOutcome) => void;
  "opponent:gone": () => void;
  "error:msg": (e: { code: ErrorCode; message: string }) => void;
}
