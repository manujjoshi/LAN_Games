// End-to-end: real HTTP server + real Socket.IO clients on an ephemeral port.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import { io as connect, type Socket } from "socket.io-client";
import { createApp } from "./app";
import type { ClientToServerEvents, ServerToClientEvents } from "../shared/events";
import type { RoomView } from "../shared/types";

type C = Socket<ServerToClientEvents, ClientToServerEvents>;
let server: ReturnType<typeof createApp>;
let url: string;
const clients: C[] = [];

beforeAll(async () => {
  server = createApp(() => "http://192.168.1.23:3000");
  await new Promise<void>((r) => server.http.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
});
afterAll(async () => {
  clients.forEach((c) => c.disconnect());
  clearInterval(server.sweepTimer);
  clearInterval(server.tickTimer);
  await server.io.close();
});

async function client(): Promise<C> {
  const c: C = connect(url, { transports: ["websocket"], forceNew: true });
  clients.push(c);
  await new Promise<void>((r) => c.on("connect", r));
  return c;
}
const emit = <T>(fn: (cb: (r: T) => void) => void) => new Promise<T>((res) => fn(res));
const next = <E extends keyof ServerToClientEvents>(c: C, ev: E) =>
  new Promise<Parameters<ServerToClientEvents[E]>[0]>((res) => c.once(ev, res as any));

describe("full game over real sockets", () => {
  it("create -> join -> approve -> play to a win -> rematch -> reconnect", async () => {
    const host = await client();
    const guest = await client();

    const created: any = await emit((cb) => host.emit("room:create", { name: "Hana" }, cb));
    expect(created.ok).toBe(true);
    expect(created.joinUrl).toBe("http://192.168.1.23:3000"); // one shared link for every game

    // guest requests (lower-case code); host sees the prompt
    const prompt = next(host, "game:state");
    const j: any = await emit((cb) => guest.emit("room:join", { code: created.code.toLowerCase(), name: "<i>Gus</i>" }, cb));
    expect(j.ok).toBe(true);
    expect(((await prompt) as RoomView).pendingRequest?.name).toBe("Gus");

    // host accepts
    const outcome = next(guest, "join:outcome");
    host.emit("join:decide", { accept: true });
    const o: any = await outcome;
    expect(o.status).toBe("accepted");
    expect(o.view.you.mark).toBe("O");

    // moves: only legal, in-turn moves are accepted
    const bad: any = await emit((cb) => guest.emit("game:move", { cell: 0 }, cb));
    expect(bad).toMatchObject({ ok: false, error: "NOT_YOUR_TURN" });

    const seq: Array<[C, number]> = [[host, 0], [guest, 3], [host, 1], [guest, 4], [host, 2]];
    for (const [c, cell] of seq) {
      const r: any = await emit((cb) => c.emit("game:move", { cell }, cb));
      expect(r.ok).toBe(true);
    }
    await new Promise((r) => setTimeout(r, 50));
    const end = await emit<any>((cb) => host.emit("room:resume", { code: created.code, token: created.token }, cb));
    expect(end.view.winner).toBe("X");
    expect(end.view.winLine).toEqual([0, 1, 2]);
    expect(end.view.score.X).toBe(1);

    // host "refreshes": new socket resumes the same seat
    host.disconnect();
    const host2 = await client();
    const back: any = await emit((cb) => host2.emit("room:resume", { code: created.code, token: created.token }, cb));
    expect(back.ok).toBe(true);
    expect(back.view.you.isHost).toBe(true);

    // rematch needs both
    host2.emit("game:rematch");
    const started = next(guest, "game:state");
    await started; // guest sees host's vote
    const both = new Promise<RoomView>((res) => guest.on("game:state", (v) => v.status === "playing" && res(v)));
    guest.emit("game:rematch");
    const v = await both;
    expect(v.turn).toBe("O"); // first mover alternated
    expect(v.score.X).toBe(1);
  });

  it("rejects bad codes, full rooms, and rate-limits brute force", async () => {
    const host = await client();
    const created: any = await emit((cb) => host.emit("room:create", {}, cb));
    const a = await client();
    const b = await client();
    const c = await client();
    await emit((cb) => a.emit("room:join", { code: created.code, name: "a" }, cb));
    const wait = next(a, "join:outcome");
    host.emit("join:decide", { accept: true });
    await wait;

    const full: any = await emit((cb) => b.emit("room:join", { code: created.code }, cb));
    expect(full).toMatchObject({ ok: false, error: "ROOM_FULL" });

    const none: any = await emit((cb) => b.emit("room:join", { code: "ZZZZZZ" }, cb));
    expect(none).toMatchObject({ ok: false, error: "ROOM_NOT_FOUND" });

    // 5 attempts per 30s per socket: the 6th is blocked even for a valid code
    const results: any[] = [];
    for (let i = 0; i < 6; i++) results.push(await emit((cb) => c.emit("room:join", { code: "ZZZZZZ" }, cb)));
    expect(results[5]).toMatchObject({ ok: false, error: "RATE_LIMITED" });
  });

  it("snakes & ladders: pick game, join, server-side dice, state sync", async () => {
    const host = await client();
    const guest = await client();
    const created: any = await emit((cb) => host.emit("room:create", { name: "H", game: "snakes" }, cb));
    expect(created.view.gameType).toBe("snakes");

    await emit((cb) => guest.emit("room:join", { code: created.code, name: "G" }, cb));
    const outcome = next(guest, "join:outcome");
    host.emit("join:decide", { accept: true });
    const o: any = await outcome;
    expect(o.view.gameType).toBe("snakes");
    expect(o.view.snl.pos).toEqual({ X: 0, O: 0 });

    // out-of-turn roll and a tic-tac-toe move are both refused
    expect(await emit<any>((cb) => guest.emit("game:roll", cb))).toMatchObject({ ok: false, error: "NOT_YOUR_TURN" });
    expect(await emit<any>((cb) => host.emit("game:move", { cell: 0 }, cb))).toMatchObject({ ok: false });

    const seen = next(guest, "game:state");
    expect(await emit<any>((cb) => host.emit("game:roll", cb))).toMatchObject({ ok: true });
    const v = (await seen) as RoomView;
    expect(v.snl!.lastRoll!.die).toBeGreaterThanOrEqual(1);
    expect(v.snl!.lastRoll!.die).toBeLessThanOrEqual(6);
    expect(v.turn).toBe("O");
  });

  it("ludo: roll / pick over sockets, server rejects illegal picks", async () => {
    const host = await client();
    const guest = await client();
    const created: any = await emit((cb) => host.emit("room:create", { name: "H", game: "ludo" }, cb));
    await emit((cb) => guest.emit("room:join", { code: created.code, name: "G" }, cb));
    const outcome = next(guest, "join:outcome");
    host.emit("join:decide", { accept: true });
    const o: any = await outcome;
    expect(o.view.ludo.tokens.X).toEqual([-1, -1, -1, -1]);

    expect(await emit<any>((cb) => guest.emit("game:roll", cb))).toMatchObject({ ok: false, error: "NOT_YOUR_TURN" });
    expect(await emit<any>((cb) => host.emit("game:pick", { token: 0 }, cb))).toMatchObject({ ok: false });

    // Dice-dependent flows (6 -> pick, captures, ...) are covered deterministically in roomManager.test.ts.
    // Here: a real roll from the host reaches the guest and changes whose turn it is (or repeats on a 6).
    const seen = next(guest, "game:state");
    expect(await emit<any>((cb) => host.emit("game:roll", cb))).toMatchObject({ ok: true });
    const v = (await seen) as RoomView;
    expect(v.ludo!.lastEvent!.die).toBeGreaterThanOrEqual(1);
    expect(v.ludo!.lastEvent!.die).toBeLessThanOrEqual(6);
    expect(v.ludo!.lastEvent!.mark).toBe("X");
  });

  it("dino race: live countdown, ~30 Hz ticks, inputs move the right runner", { timeout: 15_000 }, async () => {
    const host = await client();
    const guest = await client();
    const created: any = await emit((cb) => host.emit("room:create", { name: "H", game: "dino" }, cb));
    await emit((cb) => guest.emit("room:join", { code: created.code, name: "G" }, cb));
    const outcome = next(guest, "join:outcome");
    host.emit("join:decide", { accept: true });
    const o: any = await outcome;
    expect(o.view.dino.phase).toBe("countdown");

    // Wait for the countdown to finish (server sends a full state when the race starts).
    const started = new Promise<RoomView>((res) => host.on("game:state", (v) => v.dino?.phase === "running" && res(v)));
    const ticks: number[] = [];
    host.on("dino:tick", () => ticks.push(Date.now()));
    await started;

    // Measure the tick rate over ~1 s of racing, jumping as the guest, ducking as the host.
    ticks.length = 0;
    guest.emit("dino:jump");
    host.emit("dino:duck", { down: true });
    let maxGuestY = 0, hostDuck = false, lastX = 0;
    const onTick = (s: any) => { maxGuestY = Math.max(maxGuestY, s.players.O.y); hostDuck ||= s.players.X.duck; lastX = s.players.X.x; };
    host.on("dino:tick", onTick);
    await new Promise((r) => setTimeout(r, 1000));
    host.off("dino:tick", onTick);

    expect(ticks.length).toBeGreaterThan(20); // ~30/s (loose bound for slow CI machines)
    expect(ticks.length).toBeLessThan(45);
    expect(maxGuestY).toBeGreaterThan(50); // the guest jumped...
    expect(hostDuck).toBe(true); // ...and the host's duck registered
    expect(lastX).toBeGreaterThan(200); // everyone is moving
  });

  it("peek: a joiner can see the host's game from the code, and lookups are rate-limited", async () => {
    const host = await client();
    const created: any = await emit((cb) => host.emit("room:create", { name: "Hana", game: "dino" }, cb));
    const joiner = await client();
    expect(await emit<any>((cb) => joiner.emit("room:peek", { code: created.code.toLowerCase() }, cb))).toEqual({ ok: true, game: "dino", hostName: "Hana", full: false });
    expect(await emit<any>((cb) => joiner.emit("room:peek", { code: "ZZZZZZ" }, cb))).toMatchObject({ ok: false, error: "ROOM_NOT_FOUND" });
    const j: any = await emit((cb) => joiner.emit("room:join", { code: created.code, name: "G" }, cb));
    expect(j).toMatchObject({ ok: true, game: "dino" });
    // 12 lookups / 30 s per socket: hammering is cut off
    const results: any[] = [];
    for (let i = 0; i < 14; i++) results.push(await emit((cb) => joiner.emit("room:peek", { code: "ZZZZZZ" }, cb)));
    expect(results.some((r) => r.error === "RATE_LIMITED")).toBe(true);
    (joiner as any).emit("room:peek", null, () => {}); // garbage doesn't crash
  });

  it("garbage payloads do not crash the server", async () => {
    const c = await client();
    (c as any).emit("room:join", null, () => {});
    (c as any).emit("game:move", "nonsense");
    (c as any).emit("join:decide", {});
    const r: any = await emit((cb) => c.emit("room:create", { name: { evil: true } as any }, cb));
    expect(r.ok).toBe(true);
  });
});
