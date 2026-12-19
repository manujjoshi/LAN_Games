// Socket.IO event names and typed payloads (see README for the table).
import type { Ack, ErrorCode, GameType, RoomView } from "./types";

export interface CreateResult {
  code: string;
  token: string;
  joinUrl: string;
  view: RoomView;
}
export interface JoinResult {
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
  "room:resume": (p: { code: string; token: string }, ack: (r: Ack<{ view: RoomView; joinUrl: string }>) => void) => void;
  "room:leave": () => void;
  "join:decide": (p: { accept: boolean }, ack?: (r: Ack) => void) => void;
  "game:move": (p: { cell: number }, ack?: (r: Ack) => void) => void;
  "game:roll": (ack?: (r: Ack) => void) => void;
  "game:pick": (p: { token: number }, ack?: (r: Ack) => void) => void;
  "game:rematch": (ack?: (r: Ack) => void) => void;
}

/** Server -> Client */
export interface ServerToClientEvents {
  "game:state": (view: RoomView) => void;
  "join:outcome": (o: JoinOutcome) => void;
  "opponent:gone": () => void;
  "error:msg": (e: { code: ErrorCode; message: string }) => void;
}
