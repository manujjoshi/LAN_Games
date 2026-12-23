// In-memory room store and lifecycle rules. Knows nothing about Socket.IO:
// it talks to the outside world through the `notify` callback, and takes its
// clock as a parameter, so everything is unit-testable with fake time.
import { randomInt } from "node:crypto";
import type { Ack, ErrorCode, GameType, Mark, RoomStatus, RoomView, Score } from "../shared/types";
import type { JoinOutcome } from "../shared/events";
import { applyMove, newGame, type GameState } from "./game";
import { applyRoll, newSnl, type SnlState } from "./snakes";
import { dinoView, newDino, pressJump, setDuck, stepDino, useItem, type DinoState } from "./dino";
import { aim as tankAim, fire as tankFire, move as tankMove, newTanks, pick as tankPick, tankLive, tankView, type TankState } from "./tanks";
import { applyPick as ludoPick, applyRoll as ludoRoll, newLudo, type LudoState } from "./ludo";
import { generateCode, generateToken, normalizeCode, sanitizeName } from "./helpers";

export const JOIN_REQUEST_TTL_MS = 60_000;
export const RECONNECT_GRACE_MS = 30_000;
export const ROOM_IDLE_TTL_MS = 30 * 60_000;

interface Seat {
  token: string;
  name: string;
  mark: Mark;
  socketId: string | null;
  disconnectedAt: number | null;
}

interface PendingRequest {
  socketId: string;
  name: string;
  expiresAt: number;
}

export interface Room {
  code: string;
  gameType: GameType;
  status: RoomStatus;
  host: Seat;
  guest: Seat | null;
  pending: PendingRequest | null;
  game: GameState; // tic-tac-toe state (unused for snakes)
  snl: SnlState; // snakes & ladders state
  ludo: LudoState; // ludo state
  dino: DinoState; // dino race state
  tanks: TankState; // tank duel state
  firstMover: Mark;
  score: Score;
  rematchVotes: Set<"host" | "guest">;
  lastActivity: number;
}

/** What the manager asks the transport layer to deliver. */
export type Notice =
  | { type: "state"; code: string } // push fresh RoomView to every connected seat
  | { type: "tick"; code: string } // dino race: push a lightweight real-time snapshot
  | { type: "live"; code: string } // tank duel: positions/aim while a player lines up a shot
  | { type: "outcome"; socketId: string; outcome: JoinOutcome }
  | { type: "gone"; socketId: string } // opponent left / timed out; room is closed
  | { type: "evict"; socketId: string }; // room closed for inactivity

type Fail = { ok: false; error: ErrorCode; message: string };
const fail = (error: ErrorCode, message: string): Fail => ({ ok: false, error, message });

export interface RoomManagerOptions {
  now?: () => number;
  notify?: (n: Notice) => void;
  makeCode?: () => string;
  /** Returns 1-6. Injectable so tests can force dice rolls. */
  rollDie?: () => number;
  /** Seed for a new dino course. Injectable for tests. */
  makeSeed?: () => number;
}

export class RoomManager {
  readonly rooms = new Map<string, Room>();
  /** socketId -> where that socket sits */
  private bySocket = new Map<string, { code: string; role: "host" | "guest" }>();
  private now: () => number;
  private notify: (n: Notice) => void;
  private makeCode: () => string;
  private rollDie: () => number;
  private makeSeed: () => number;

  constructor(opts: RoomManagerOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.notify = opts.notify ?? (() => {});
    this.makeCode = opts.makeCode ?? generateCode;
    this.rollDie = opts.rollDie ?? (() => randomInt(1, 7));
    this.makeSeed = opts.makeSeed ?? (() => randomInt(1, 2 ** 31 - 1));
  }

  // ---------- creation / joining ----------

  createRoom(socketId: string, name: unknown, gameType: unknown = "tictactoe"): { code: string; token: string } {
    this.detach(socketId); // a socket can only be in one room
    let code = this.makeCode();
    for (let i = 0; this.rooms.has(code) && i < 50; i++) code = this.makeCode();
    const token = generateToken();
    const t = this.now();
    const room: Room = {
      code,
      gameType: gameType === "snakes" || gameType === "ludo" || gameType === "dino" || gameType === "tanks" ? gameType : "tictactoe",
      status: "waiting",
      host: { token, name: sanitizeName(name, "Host"), mark: "X", socketId, disconnectedAt: null },
      guest: null,
      pending: null,
      game: newGame("X"),
      snl: newSnl("X"),
      ludo: newLudo("X"),
      dino: newDino(this.makeSeed()),
      tanks: newTanks(this.makeSeed(), "X"),
      firstMover: "X",
      score: { X: 0, O: 0, draws: 0 },
      rematchVotes: new Set(),
      lastActivity: t,
    };
    this.rooms.set(code, room);
    this.bySocket.set(socketId, { code, role: "host" });
    return { code, token };
  }

  /** Which game is this code for? (No side effects; the handler rate-limits it like a join attempt.) */
  peek(rawCode: unknown): Ack<{ game: GameType; hostName: string; full: boolean }> {
    const code = normalizeCode(rawCode);
    const room = code ? this.rooms.get(code) : undefined;
    if (!room) return fail("ROOM_NOT_FOUND", "No game found with that code.");
    return { ok: true, game: room.gameType, hostName: room.host.name, full: !!room.guest };
  }

  /** Rooms that are waiting for a second player (newest first), excluding the asking socket's own room. */
  listOpen(socketId: string): Array<{ code: string; game: GameType; hostName: string; busy: boolean }> {
    const own = this.bySocket.get(socketId)?.code;
    return [...this.rooms.values()]
      .filter((r) => r.status === "waiting" && !r.guest && r.code !== own)
      .reverse()
      .slice(0, 12)
      .map((r) => ({ code: r.code, game: r.gameType, hostName: r.host.name, busy: !!r.pending }));
  }

  /** Guest asks to join. Host must still approve. */
  requestJoin(socketId: string, rawCode: unknown, name: unknown): Ack<{ code: string; game: GameType }> {
    const code = normalizeCode(rawCode);
    const room = code ? this.rooms.get(code) : undefined;
    if (!code || !room) return fail("ROOM_NOT_FOUND", "No game found with that code.");
    if (room.guest) return fail("ROOM_FULL", "Room is full.");
    if (this.bySocket.get(socketId)?.code === code) return fail("INVALID_REQUEST", "You are already in this room.");
    if (room.pending && room.pending.socketId !== socketId) return fail("ROOM_BUSY", "Someone else is waiting for approval. Try again shortly.");

    room.pending = {
      socketId,
      name: sanitizeName(name, "Player"),
      expiresAt: this.now() + JOIN_REQUEST_TTL_MS,
    };
    this.touch(room);
    this.notify({ type: "state", code });
    return { ok: true, code, game: room.gameType };
  }

  /** Host accepts or declines the pending request. */
  decide(socketId: string, accept: boolean): Ack {
    const room = this.roomOf(socketId, "host");
    if (!room) return fail("NOT_HOST", "Only the host can do that.");
    const p = room.pending;
    if (!p) return fail("INVALID_REQUEST", "No join request to answer.");
    room.pending = null;
    this.touch(room);

    if (!accept) {
      this.notify({ type: "outcome", socketId: p.socketId, outcome: { status: "declined" } });
      this.notify({ type: "state", code: room.code });
      return { ok: true };
    }

    const token = generateToken();
    room.guest = { token, name: p.name, mark: "O", socketId: p.socketId, disconnectedAt: null };
    this.detach(p.socketId);
    this.bySocket.set(p.socketId, { code: room.code, role: "guest" });
    room.status = "playing";
    this.startRound(room);
    this.notify({
      type: "outcome",
      socketId: p.socketId,
      outcome: { status: "accepted", token, view: this.viewFor(room, "guest") },
    });
    this.notify({ type: "state", code: room.code });
    return { ok: true };
  }

  // ---------- gameplay ----------

  move(socketId: string, cell: unknown): Ack {
    const loc = this.bySocket.get(socketId);
    const room = loc && this.rooms.get(loc.code);
    if (!loc || !room) return fail("NOT_IN_ROOM", "You are not in a game.");
    if (room.status !== "playing") return fail(room.status === "finished" ? "GAME_OVER" : "GAME_NOT_STARTED", "The game is not in progress.");

    if (room.gameType !== "tictactoe") return fail("INVALID_REQUEST", "This game doesn't use board moves.");
    const seat = room[loc.role]!;
    const res = applyMove(room.game, cell, seat.mark);
    if (!res.ok) return fail(res.error, errorText(res.error));

    room.game = res.state;
    if (res.state.winner) {
      room.status = "finished";
      if (res.state.winner === "draw") room.score.draws++;
      else room.score[res.state.winner]++;
    }
    this.touch(room);
    this.notify({ type: "state", code: room.code });
    return { ok: true };
  }

  /** Dice games (snakes & ladders, ludo): the SERVER rolls the die, so players can't cheat. */
  roll(socketId: string): Ack {
    const loc = this.bySocket.get(socketId);
    const room = loc && this.rooms.get(loc.code);
    if (!loc || !room) return fail("NOT_IN_ROOM", "You are not in a game.");
    if (room.gameType !== "snakes" && room.gameType !== "ludo") return fail("INVALID_REQUEST", "This game doesn't use dice.");
    if (room.status !== "playing") return fail(room.status === "finished" ? "GAME_OVER" : "GAME_NOT_STARTED", "The game is not in progress.");

    const mark = room[loc.role]!.mark;
    // Validate BEFORE rolling so a rejected request never consumes a die.
    if (room.gameType === "snakes") {
      if (room.snl.turn !== mark) return fail("NOT_YOUR_TURN", errorText("NOT_YOUR_TURN"));
      const res = applyRoll(room.snl, mark, this.rollDie());
      if (!res.ok) return fail(res.error, errorText(res.error));
      room.snl = res.state;
      this.afterMove(room, res.state.winner);
    } else {
      if (room.ludo.turn !== mark) return fail("NOT_YOUR_TURN", errorText("NOT_YOUR_TURN"));
      if (room.ludo.phase !== "roll") return fail("INVALID_REQUEST", "Pick a token to move first.");
      const res = ludoRoll(room.ludo, mark, this.rollDie());
      if (!res.ok) return fail(res.error, errorText(res.error));
      room.ludo = res.state;
      this.afterMove(room, res.state.winner);
    }
    return { ok: true };
  }

  /** Ludo: choose which token to move after a roll that had several options. */
  pick(socketId: string, token: unknown): Ack {
    const loc = this.bySocket.get(socketId);
    const room = loc && this.rooms.get(loc.code);
    if (!loc || !room) return fail("NOT_IN_ROOM", "You are not in a game.");
    if (room.gameType !== "ludo") return fail("INVALID_REQUEST", "This game doesn't use tokens.");
    if (room.status !== "playing") return fail(room.status === "finished" ? "GAME_OVER" : "GAME_NOT_STARTED", "The game is not in progress.");

    const res = ludoPick(room.ludo, room[loc.role]!.mark, token);
    if (!res.ok) return fail(res.error, errorText(res.error));
    room.ludo = res.state;
    this.afterMove(room, res.state.winner);
    return { ok: true };
  }

  /** Shared bookkeeping after a dice-game action. */
  private afterMove(room: Room, winner: Mark | null) {
    if (winner) {
      room.status = "finished";
      room.score[winner]++;
    }
    this.touch(room);
    this.notify({ type: "state", code: room.code });
  }

  // ---------- dino race (real time) ----------

  /** Advance every running dino race by dt seconds. Call ~30x per second. */
  tick(dt: number) {
    for (const room of this.rooms.values()) {
      if (room.gameType !== "dino" || room.status !== "playing") continue;
      // Pause while either player is disconnected so nobody loses a race to a Wi-Fi blip.
      if (!room.host.socketId || !room.guest?.socketId) continue;
      const before = room.dino.phase;
      stepDino(room.dino, dt);
      this.touch(room);
      if (room.dino.phase === "done") {
        room.status = "finished";
        const w = room.dino.winner;
        if (w === "draw") room.score.draws++;
        else if (w) room.score[w]++;
        this.notify({ type: "state", code: room.code });
      } else if (room.dino.phase !== before) {
        this.notify({ type: "state", code: room.code }); // countdown finished: "GO!"
      } else {
        this.notify({ type: "tick", code: room.code });
      }
    }
  }

  /** Dino input: jump pressed. Silently ignored if the sender isn't in a running race. */
  dinoJump(socketId: string) {
    const room = this.dinoRoomOf(socketId);
    if (room) pressJump(room.dino, room[this.bySocket.get(socketId)!.role]!.mark);
  }

  /** Dino input: use the held item (turbo / sabotage). */
  dinoItem(socketId: string) {
    const room = this.dinoRoomOf(socketId);
    if (room) useItem(room.dino, room[this.bySocket.get(socketId)!.role]!.mark);
  }

  /** Dino input: duck held/released. */
  dinoDuck(socketId: string, down: boolean) {
    const room = this.dinoRoomOf(socketId);
    if (room) setDuck(room.dino, room[this.bySocket.get(socketId)!.role]!.mark, !!down);
  }

  private dinoRoomOf(socketId: string): Room | undefined {
    const loc = this.bySocket.get(socketId);
    const room = loc && this.rooms.get(loc.code);
    return room && room.gameType === "dino" && room.status === "playing" ? room : undefined;
  }

  // ---------- tank duel (turn based) ----------

  /** Fire a weapon. The server simulates the whole shot; clients just replay it. */
  tankFire(socketId: string, p: { weapon?: unknown; angle?: unknown; power?: unknown }): Ack {
    const found = this.tankRoomOf(socketId);
    if (!found) return fail("NOT_IN_ROOM", "You are not in a game.");
    const { room, mark } = found;
    if (room.status !== "playing") return fail(room.status === "finished" ? "GAME_OVER" : "GAME_NOT_STARTED", "The game is not in progress.");
    if (!room.host.socketId || !room.guest?.socketId) return fail("INVALID_REQUEST", "Waiting for your opponent to reconnect.");
    const res = tankFire(room.tanks, mark, p, this.now());
    if (!res.ok) return res;
    room.tanks = res.state;
    if (res.state.winner) {
      room.status = "finished";
      if (res.state.winner === "draw") room.score.draws++;
      else room.score[res.state.winner]++;
    }
    this.touch(room);
    this.notify({ type: "state", code: room.code });
    return { ok: true };
  }

  /** Draft a weapon during the shop phase. */
  tankPick(socketId: string, weapon: unknown): Ack {
    const found = this.tankRoomOf(socketId);
    if (!found) return fail("NOT_IN_ROOM", "You are not in a game.");
    const { room, mark } = found;
    if (room.status !== "playing") return fail(room.status === "finished" ? "GAME_OVER" : "GAME_NOT_STARTED", "The game is not in progress.");
    const res = tankPick(room.tanks, mark, weapon);
    if (!res.ok) return res;
    room.tanks = res.state;
    this.touch(room);
    this.notify({ type: "state", code: room.code });
    return { ok: true };
  }

  /** Drive one step. Silently ignored when not allowed. */
  tankMove(socketId: string, dir: unknown) {
    const found = this.tankRoomOf(socketId);
    if (found && found.room.status === "playing" && tankMove(found.room.tanks, found.mark, dir, this.now())) {
      this.touch(found.room);
      this.notify({ type: "live", code: found.room.code });
    }
  }

  tankAim(socketId: string, angle: unknown, power: unknown) {
    const found = this.tankRoomOf(socketId);
    if (found && found.room.status === "playing" && tankAim(found.room.tanks, found.mark, angle, power, this.now())) {
      this.touch(found.room);
      this.notify({ type: "live", code: found.room.code });
    }
  }

  tankSnapshot(code: string) {
    const room = this.rooms.get(code);
    return room && room.gameType === "tanks" ? tankLive(room.tanks) : null;
  }

  private tankRoomOf(socketId: string): { room: Room; mark: Mark } | undefined {
    const loc = this.bySocket.get(socketId);
    const room = loc && this.rooms.get(loc.code);
    if (!loc || !room || room.gameType !== "tanks") return undefined;
    return { room, mark: room[loc.role]!.mark };
  }

  /** Both players must vote; the first mover alternates each rematch. */
  rematch(socketId: string): Ack {
    const loc = this.bySocket.get(socketId);
    const room = loc && this.rooms.get(loc.code);
    if (!loc || !room) return fail("NOT_IN_ROOM", "You are not in a game.");
    if (room.status !== "finished") return fail("INVALID_REQUEST", "The game is not over yet.");

    room.rematchVotes.add(loc.role);
    if (room.rematchVotes.size === 2) {
      room.firstMover = room.firstMover === "X" ? "O" : "X";
      this.startRound(room);
    }
    this.touch(room);
    this.notify({ type: "state", code: room.code });
    return { ok: true };
  }

  // ---------- connection lifecycle ----------

  /** Re-attach a returning player to their seat using their token. */
  resume(socketId: string, rawCode: unknown, token: unknown): Ack<{ view: RoomView }> {
    const code = normalizeCode(rawCode);
    const room = code ? this.rooms.get(code) : undefined;
    if (!room) return fail("ROOM_NOT_FOUND", "That game no longer exists.");
    const role = room.host.token === token ? "host" : room.guest?.token === token ? "guest" : null;
    if (typeof token !== "string" || !role) return fail("BAD_TOKEN", "Could not rejoin that seat.");

    const seat = room[role]!;
    if (seat.socketId && seat.socketId !== socketId) this.bySocket.delete(seat.socketId); // old tab/socket
    const existing = this.bySocket.get(socketId);
    if (existing && (existing.code !== room.code || existing.role !== role)) this.detach(socketId);
    seat.socketId = socketId;
    seat.disconnectedAt = null;
    this.bySocket.set(socketId, { code: room.code, role });
    this.touch(room);
    this.notify({ type: "state", code: room.code });
    return { ok: true, view: this.viewFor(room, role) };
  }

  /** Socket dropped. Seats get a grace period; pending requests are withdrawn. */
  disconnect(socketId: string) {
    for (const room of this.rooms.values()) {
      if (room.pending?.socketId === socketId) {
        room.pending = null;
        this.notify({ type: "state", code: room.code });
      }
    }
    const loc = this.bySocket.get(socketId);
    if (!loc) return;
    this.bySocket.delete(socketId);
    const room = this.rooms.get(loc.code);
    const seat = room?.[loc.role];
    if (!room || !seat || seat.socketId !== socketId) return;
    seat.socketId = null;
    seat.disconnectedAt = this.now();
    this.notify({ type: "state", code: room.code });
  }

  /** Deliberate leave: the room closes and the opponent is told. */
  leave(socketId: string) {
    const loc = this.bySocket.get(socketId);
    const room = loc && this.rooms.get(loc.code);
    if (!loc || !room) return;
    const other = room[loc.role === "host" ? "guest" : "host"];
    if (other?.socketId) this.notify({ type: "gone", socketId: other.socketId });
    this.closeRoom(room);
  }

  /** Call periodically (every few seconds) to apply every timeout rule. */
  sweep() {
    const t = this.now();
    for (const room of [...this.rooms.values()]) {
      // 1. Idle too long
      if (t - room.lastActivity >= ROOM_IDLE_TTL_MS) {
        for (const s of [room.host, room.guest]) if (s?.socketId) this.notify({ type: "evict", socketId: s.socketId });
        this.closeRoom(room);
        continue;
      }
      // 2. Join request expired
      if (room.pending && t >= room.pending.expiresAt) {
        const sid = room.pending.socketId;
        room.pending = null;
        this.notify({ type: "outcome", socketId: sid, outcome: { status: "expired" } });
        this.notify({ type: "state", code: room.code });
      }
      // 3. Disconnected seat did not return within the grace period
      const expired = (s: Seat | null) => !!s && s.disconnectedAt !== null && t - s.disconnectedAt >= RECONNECT_GRACE_MS;
      if (expired(room.host) || expired(room.guest)) {
        for (const s of [room.host, room.guest]) if (s?.socketId) this.notify({ type: "gone", socketId: s.socketId });
        this.closeRoom(room);
      }
    }
  }

  // ---------- views ----------

  /** Real-time snapshot for the dino race, or null. */
  dinoSnapshot(code: string) {
    const room = this.rooms.get(code);
    return room && room.gameType === "dino" ? dinoView(room.dino) : null;
  }

  getRoom(code: string) {
    return this.rooms.get(code);
  }

  /** Sockets currently attached to a room, with the role each plays. */
  seatsOf(code: string): Array<{ socketId: string; role: "host" | "guest" }> {
    const room = this.rooms.get(code);
    if (!room) return [];
    const out: Array<{ socketId: string; role: "host" | "guest" }> = [];
    if (room.host.socketId) out.push({ socketId: room.host.socketId, role: "host" });
    if (room.guest?.socketId) out.push({ socketId: room.guest.socketId, role: "guest" });
    return out;
  }

  viewFor(room: Room, role: "host" | "guest"): RoomView {
    const me = room[role]!;
    const other = room[role === "host" ? "guest" : "host"];
    const snakes = room.gameType === "snakes";
    const ludo = room.gameType === "ludo";
    const dino = room.gameType === "dino";
    const tanks = room.gameType === "tanks";
    const g = snakes
      ? { board: newGame().board, turn: room.snl.turn, winner: room.snl.winner as Mark | "draw" | null, winLine: null }
      : ludo
        ? { board: newGame().board, turn: room.ludo.turn, winner: room.ludo.winner as Mark | "draw" | null, winLine: null }
        : dino
          ? { board: newGame().board, turn: "X" as Mark, winner: room.dino.winner, winLine: null }
          : tanks
            ? { board: newGame().board, turn: room.tanks.phase === "draft" ? room.tanks.pickTurn : room.tanks.turn, winner: room.tanks.winner, winLine: null }
            : room.game;
    return {
      code: room.code,
      gameType: room.gameType,
      status: room.status,
      you: { mark: me.mark, name: me.name, isHost: role === "host" },
      opponent: other
        ? {
            name: other.name,
            connected: other.socketId !== null,
            graceEndsAt: other.disconnectedAt !== null ? other.disconnectedAt + RECONNECT_GRACE_MS : null,
          }
        : null,
      board: g.board.slice(),
      turn: g.turn,
      winner: g.winner,
      winLine: g.winLine,
      score: { ...room.score },
      rematch: {
        you: room.rematchVotes.has(role),
        opponent: room.rematchVotes.has(role === "host" ? "guest" : "host"),
      },
      snl: snakes ? { pos: { ...room.snl.pos }, lastRoll: room.snl.lastRoll ? { ...room.snl.lastRoll } : null } : null,
      ludo: ludo
        ? {
            tokens: { X: room.ludo.tokens.X.slice(), O: room.ludo.tokens.O.slice() },
            phase: room.ludo.phase,
            die: room.ludo.die,
            legal: room.ludo.legal.slice(),
            lastEvent: room.ludo.lastEvent ? { ...room.ludo.lastEvent } : null,
          }
        : null,
      dino: dino ? dinoView(room.dino) : null,
      tanks: tanks ? tankView(room.tanks) : null,
      pendingRequest:
        role === "host" && room.pending ? { name: room.pending.name, expiresAt: room.pending.expiresAt } : null,
    };
  }

  // ---------- internals ----------

  private roomOf(socketId: string, role: "host" | "guest"): Room | undefined {
    const loc = this.bySocket.get(socketId);
    if (!loc || loc.role !== role) return undefined;
    return this.rooms.get(loc.code);
  }

  private startRound(room: Room) {
    room.game = newGame(room.firstMover);
    room.snl = newSnl(room.firstMover);
    room.ludo = newLudo(room.firstMover);
    room.dino = newDino(this.makeSeed()); // fresh course every race
    room.tanks = newTanks(this.makeSeed(), room.firstMover); // fresh battlefield
    room.rematchVotes.clear();
    room.status = "playing";
  }

  private touch(room: Room) {
    room.lastActivity = this.now();
  }

  private detach(socketId: string) {
    const loc = this.bySocket.get(socketId);
    if (loc) this.leave(socketId);
  }

  private closeRoom(room: Room) {
    for (const s of [room.host, room.guest]) if (s?.socketId) this.bySocket.delete(s.socketId);
    this.rooms.delete(room.code);
  }
}

function errorText(e: ErrorCode): string {
  switch (e) {
    case "NOT_YOUR_TURN": return "It's not your turn.";
    case "CELL_TAKEN": return "That square is already taken.";
    case "OUT_OF_RANGE": return "Invalid square.";
    case "GAME_OVER": return "The game is over.";
    case "INVALID_REQUEST": return "That isn't allowed right now.";
    default: return "Invalid move.";
  }
}
