import { beforeEach, describe, expect, it } from "vitest";
import { ROUNDS } from "../shared/tanks";
import { RoomManager, type Notice } from "./roomManager";

let t: number;
let notices: Notice[];
let m: RoomManager;
beforeEach(() => {
  t = 1_000_000;
  notices = [];
  m = new RoomManager({ now: () => t, notify: (n) => notices.push(n), makeSeed: () => 77 });
});

function start(draft = true) {
  const { code } = m.createRoom("H", "Hosty", "tanks");
  m.requestJoin("G", code, "Guesty");
  m.decide("H", true);
  if (draft) {
    const ids = view(code, "host").tanks!.pool;
    for (let i = 0; i < 20; i++) {
      const v = view(code, "host");
      expect(m.tankPick(v.turn === "X" ? "H" : "G", ids[i])).toEqual({ ok: true });
    }
  }
  return code;
}
const hand = (code: string, role: "host" | "guest") => view(code, role).tanks!.picks[role === "host" ? "X" : "O"];
const view = (code: string, role: "host" | "guest") => m.viewFor(m.getRoom(code)!, role);

describe("tank duel room", () => {
  it("starts with a weapon draft: the second shooter picks first, picks alternate, then battle begins", () => {
    const code = start(false);
    const h = view(code, "host");
    expect(h.gameType).toBe("tanks");
    expect(h.tanks?.terrain).toHaveLength(900);
    expect(h.tanks?.phase).toBe("draft");
    expect(h.tanks?.pool.length).toBeGreaterThanOrEqual(24);
    expect(h.turn).toBe("O"); // draft turn
    expect(m.tankPick("H", "missile")).toMatchObject({ ok: false, error: "NOT_YOUR_TURN" });
    expect(m.tankPick("G", "missile")).toEqual({ ok: true });
    expect(m.tankPick("H", "missile")).toMatchObject({ ok: false }); // taken
    expect(m.tankPick("H", "nuke")).toEqual({ ok: true });
    expect(view(code, "guest").tanks?.picks).toEqual({ X: ["nuke"], O: ["missile"] });
    // no shooting during the draft
    expect(m.tankFire("H", { weapon: "nuke", angle: 50, power: 50 })).toMatchObject({ ok: false });
    m.tankMove("H", 1);
    expect(notices.some((n) => n.type === "live")).toBe(false);
  });

  it("after 10 picks each the battle starts and X (the first mover) shoots", () => {
    const code = start();
    const h = view(code, "host");
    expect(h.tanks?.phase).toBe("battle");
    expect(h.tanks?.picks.X).toHaveLength(10);
    expect(h.tanks?.picks.O).toHaveLength(10);
    expect(h.turn).toBe("X");
    expect(h.snl).toBeNull();
  });

  it("only the player on turn can fire; the shot comes with a replay and flips the turn", () => {
    const code = start();
    const mine = hand(code, "host"), theirs = hand(code, "guest");
    expect(m.tankFire("G", { weapon: theirs[0], angle: 120, power: 50 })).toMatchObject({ ok: false, error: "NOT_YOUR_TURN" });
    expect(m.tankFire("H", { weapon: mine[0], angle: 50, power: 60 })).toEqual({ ok: true });
    const v = view(code, "guest");
    expect(v.turn).toBe("O");
    expect(v.tanks?.shot?.id).toBe(1);
    expect(v.tanks?.shot?.paths.length).toBeGreaterThan(0);
    expect(v.tanks?.used.X).toEqual([mine[0]]);
    // still showing the replay
    expect(m.tankFire("G", { weapon: theirs[0], angle: 120, power: 50 })).toMatchObject({ ok: false, error: "INVALID_REQUEST" });
    t += 60_000;
    expect(m.tankFire("G", { weapon: theirs[0], angle: 120, power: 50 })).toEqual({ ok: true });
  });

  it("driving and aiming broadcast a live update, only for the player on turn", () => {
    const code = start();
    notices.length = 0;
    m.tankMove("G", 1);
    m.tankAim("G", 100, 40);
    expect(notices).toHaveLength(0);
    m.tankMove("H", 1);
    m.tankAim("H", 80, 70);
    expect(notices.filter((n) => n.type === "live")).toHaveLength(2);
    const snap = m.tankSnapshot(code)!;
    expect(snap.x.X).toBe(114);
    expect(snap.angle.X).toBe(80);
    expect(snap.power.X).toBe(70);
    expect(snap.fuel).toBe(76);
  });

  it("a full match ends with a winner, updates the session score, and rematch starts fresh", () => {
    const code = start();
    for (let i = 0; i < ROUNDS * 2; i++) {
      const role = i % 2 === 0 ? "host" : "guest";
      const sock = role === "host" ? "H" : "G";
      const v = view(code, role);
      const w = v.tanks!.picks[v.you.mark].find((id) => !v.tanks!.used[v.you.mark].includes(id))!;
      expect(m.tankFire(sock, { weapon: w, angle: role === "host" ? 55 : 125, power: 45 + i }), `shot ${i}`).toEqual({ ok: true });
      t += 60_000;
    }
    const v = view(code, "host");
    expect(v.status).toBe("finished");
    expect(v.winner).not.toBeNull();
    const total = v.score.X + v.score.O + v.score.draws;
    expect(total).toBe(1);
    expect(m.tankFire("H", { weapon: v.tanks!.picks.X[0], angle: 50, power: 50 })).toMatchObject({ ok: false, error: "GAME_OVER" });

    m.rematch("H"); m.rematch("G");
    const again = view(code, "host");
    expect(again.status).toBe("playing");
    expect(again.tanks?.phase).toBe("draft"); // a rematch re-drafts
    expect(again.tanks?.picks).toEqual({ X: [], O: [] });
    expect(again.tanks?.shots).toBe(0);
    expect(again.tanks?.shot).toBeNull();
    expect(again.turn).toBe("X"); // draft turn: first mover is now O, so X drafts first
  });

  it("cannot fire while the opponent is disconnected", () => {
    const code = start();
    m.disconnect("G");
    const w = hand(code, "host")[0];
    expect(m.tankFire("H", { weapon: w, angle: 50, power: 50 })).toMatchObject({ ok: false });
  });

  it("other games ignore tank events", () => {
    const { code } = m.createRoom("H2", "A", "dino");
    m.requestJoin("G2", code, "B");
    m.decide("H2", true);
    expect(m.tankFire("H2", { weapon: "missile", angle: 50, power: 50 })).toMatchObject({ ok: false });
    m.tankMove("H2", 1);
    expect(notices.some((n) => n.type === "live")).toBe(false);
  });
});
