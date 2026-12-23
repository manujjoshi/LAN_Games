// Wires Socket.IO events to the RoomManager. All validation of *who* may do
// *what* lives in the manager; this file adds transport concerns + rate limits.
import type { Server, Socket } from "socket.io";
import type { ClientToServerEvents, ServerToClientEvents } from "../shared/events";
import { RoomManager, type Notice } from "./roomManager";
import { RateLimiter } from "./helpers";

export type IoServer = Server<ClientToServerEvents, ServerToClientEvents>;
type Sock = Socket<ClientToServerEvents, ServerToClientEvents>;

const bad = { ok: false as const, error: "INVALID_REQUEST" as const, message: "Invalid request." };
const limited = { ok: false as const, error: "RATE_LIMITED" as const, message: "Too many attempts. Please wait a moment." };

export interface Wiring {
  manager: RoomManager;
  /** Base URL used for join links, e.g. http://192.168.1.23:3000 */
  baseUrl: () => string;
  sweepTimer: NodeJS.Timeout;
  tickTimer: NodeJS.Timeout;
}

export function attachHandlers(io: IoServer, baseUrl: () => string): Wiring {
  const joinPerSocket = new RateLimiter(5, 30_000); // brute-force guard
  const joinPerIp = new RateLimiter(20, 60_000); // survives reconnects (fresh socket ids)
  const createPerIp = new RateLimiter(20, 60_000);
  const peekPerSocket = new RateLimiter(12, 30_000); // lookups while typing a code; still far too slow to brute-force
  const listPerSocket = new RateLimiter(30, 10_000); // the home screen refreshes the open-games list every few seconds
  const peekPerIp = new RateLimiter(40, 60_000);
  const tankInputPerSocket = new RateLimiter(60, 1_000); // driving + aim updates
  const inputPerSocket = new RateLimiter(40, 1_000); // dino inputs: generous for button mashing, blocks floods

  const deliver = (n: Notice) => {
    switch (n.type) {
      case "state":
        for (const { socketId, role } of mgr.seatsOf(n.code)) {
          const room = mgr.getRoom(n.code);
          if (room) io.to(socketId).emit("game:state", mgr.viewFor(room, role));
        }
        break;
      case "tick": {
        const snap = mgr.dinoSnapshot(n.code);
        if (snap) for (const { socketId } of mgr.seatsOf(n.code)) io.to(socketId).volatile.emit("dino:tick", snap);
        break;
      }
      case "live": {
        const live = mgr.tankSnapshot(n.code);
        if (live) for (const { socketId } of mgr.seatsOf(n.code)) io.to(socketId).volatile.emit("tank:live", live);
        break;
      }
      case "outcome":
        io.to(n.socketId).emit("join:outcome", n.outcome);
        break;
      case "gone":
      case "evict":
        io.to(n.socketId).emit("opponent:gone");
        break;
    }
  };
  const mgr = new RoomManager({ notify: deliver });

  io.on("connection", (socket: Sock) => {
    const ip = socket.handshake.address;

    socket.on("room:create", (p, ack) => {
      if (typeof ack !== "function") return;
      if (!createPerIp.allow(ip)) return ack(limited);
      const { code, token } = mgr.createRoom(socket.id, p?.name, p?.game);
      const room = mgr.getRoom(code)!;
      ack({ ok: true, code, token, joinUrl: baseUrl(), view: mgr.viewFor(room, "host") });
    });

    socket.on("room:join", (p, ack) => {
      if (typeof ack !== "function") return;
      if (!p || typeof p !== "object") return ack(bad);
      // Every attempt counts, successful or not, so codes can't be enumerated.
      if (!joinPerSocket.allow(socket.id) || !joinPerIp.allow(ip)) return ack(limited);
      ack(mgr.requestJoin(socket.id, p.code, p.name));
    });

    socket.on("room:peek", (p, ack) => {
      if (typeof ack !== "function") return;
      if (!p || typeof p !== "object") return ack(bad);
      if (!peekPerSocket.allow(socket.id) || !peekPerIp.allow(ip)) return ack(limited);
      ack(mgr.peek(p.code));
    });

    socket.on("room:list", (ack) => {
      if (typeof ack !== "function") return;
      if (!listPerSocket.allow(socket.id)) return ack(limited);
      ack({ ok: true, rooms: mgr.listOpen(socket.id) });
    });

    socket.on("room:resume", (p, ack) => {
      if (typeof ack !== "function") return;
      if (!p || typeof p !== "object") return ack(bad);
      if (!joinPerSocket.allow(socket.id) || !joinPerIp.allow(ip)) return ack(limited);
      const r = mgr.resume(socket.id, p.code, p.token);
      ack(r.ok ? { ok: true, view: r.view, joinUrl: baseUrl() } : r);
    });

    socket.on("room:leave", () => mgr.leave(socket.id));

    socket.on("join:decide", (p, ack) => {
      const r = p && typeof p.accept === "boolean" ? mgr.decide(socket.id, p.accept) : bad;
      if (typeof ack === "function") ack(r);
    });

    socket.on("game:move", (p, ack) => {
      const r = p && typeof p === "object" ? mgr.move(socket.id, p.cell) : bad;
      if (typeof ack === "function") ack(r);
    });

    socket.on("game:roll", (ack) => {
      const r = mgr.roll(socket.id);
      if (typeof ack === "function") ack(r);
    });

    socket.on("game:pick", (p, ack) => {
      const r = p && typeof p === "object" ? mgr.pick(socket.id, p.token) : bad;
      if (typeof ack === "function") ack(r);
    });

    socket.on("dino:jump", () => {
      if (inputPerSocket.allow(socket.id)) mgr.dinoJump(socket.id);
    });

    socket.on("dino:item", () => {
      if (inputPerSocket.allow(socket.id)) mgr.dinoItem(socket.id);
    });

    socket.on("dino:duck", (p) => {
      if (p && typeof p.down === "boolean" && inputPerSocket.allow(socket.id)) mgr.dinoDuck(socket.id, p.down);
    });

    socket.on("tank:fire", (p, ack) => {
      const r = p && typeof p === "object" && tankInputPerSocket.allow(socket.id) ? mgr.tankFire(socket.id, p) : bad;
      if (typeof ack === "function") ack(r);
    });

    socket.on("tank:pick", (p, ack) => {
      const r = p && typeof p === "object" && tankInputPerSocket.allow(socket.id) ? mgr.tankPick(socket.id, p.weapon) : bad;
      if (typeof ack === "function") ack(r);
    });

    socket.on("tank:move", (p) => {
      if (p && typeof p === "object" && tankInputPerSocket.allow(socket.id)) mgr.tankMove(socket.id, p.dir);
    });

    socket.on("tank:aim", (p) => {
      if (p && typeof p === "object" && tankInputPerSocket.allow(socket.id)) mgr.tankAim(socket.id, p.angle, p.power);
    });

    socket.on("game:rematch", (ack) => {
      const r = mgr.rematch(socket.id);
      if (typeof ack === "function") ack(r);
    });

    socket.on("disconnect", () => {
      joinPerSocket.forget(socket.id);
      peekPerSocket.forget(socket.id);
      listPerSocket.forget(socket.id);
      inputPerSocket.forget(socket.id);
      tankInputPerSocket.forget(socket.id);
      mgr.disconnect(socket.id);
    });
  });

  // Real-time loop for dino races (~30 Hz). dt is measured, not assumed, and capped after stalls.
  let last = Date.now();
  const tickTimer = setInterval(() => {
    const now = Date.now();
    mgr.tick(Math.min(0.1, (now - last) / 1000));
    last = now;
  }, 33);
  tickTimer.unref();

  const sweepTimer = setInterval(() => {
    mgr.sweep();
    joinPerSocket.prune();
    joinPerIp.prune();
    peekPerSocket.prune();
    peekPerIp.prune();
    listPerSocket.prune();
    createPerIp.prune();
  }, 2_000);
  sweepTimer.unref();

  return { manager: mgr, baseUrl, sweepTimer, tickTimer };
}
