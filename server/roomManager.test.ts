import { beforeEach, describe, expect, it } from "vitest";
import {
  JOIN_REQUEST_TTL_MS, RECONNECT_GRACE_MS, ROOM_IDLE_TTL_MS, RoomManager, type Notice,
} from "./roomManager";

let t: number;
let notices: Notice[];
let m: RoomManager;

beforeEach(() => {
  t = 1_000_000;
  notices = [];
  m = new RoomManager({ now: () => t, notify: (n) => notices.push(n) });
});

/** host "H" creates a room, guest "G" joins and is accepted. */
function startGame() {
  const { code, token: hostToken } = m.createRoom("H", "Hosty");
  m.requestJoin("G", code, "Guesty");
  m.decide("H", true);
  const guestToken = notices.find((n) => n.type === "outcome" && n.outcome.status === "accepted") as any;
  return { code, hostToken, guestToken: guestToken.outcome.token as string };
}

describe("create / join / approve", () => {
  it("creates a waiting room with a valid code", () => {
    const { code } = m.createRoom("H", "Hosty");
    const room = m.getRoom(code)!;
    expect(room.status).toBe("waiting");
    expect(m.viewFor(room, "host").you).toEqual({ mark: "X", name: "Hosty", isHost: true });
  });

  it("join is case-insensitive and shows a pending request to the host only", () => {
    const { code } = m.createRoom("H", "Hosty");
    expect(m.requestJoin("G", code.toLowerCase(), "<b>Gus</b>")).toEqual({ ok: true, code, game: "tictactoe" });
    const room = m.getRoom(code)!;
    expect(m.viewFor(room, "host").pendingRequest?.name).toBe("Gus");
    expect(room.status).toBe("waiting"); // game does not start until accepted
  });

  it("accept starts the game; guest is O; host moves first", () => {
    const { code } = startGame();
    const room = m.getRoom(code)!;
    expect(room.status).toBe("playing");
    const gv = m.viewFor(room, "guest");
    expect(gv.you.mark).toBe("O");
    expect(gv.turn).toBe("X");
    expect(gv.opponent?.name).toBe("Hosty");
  });

  it("decline notifies the guest and keeps the room open for others", () => {
    const { code } = m.createRoom("H", "Hosty");
    m.requestJoin("G", code, "G");
    m.decide("H", false);
    expect(notices).toContainEqual({ type: "outcome", socketId: "G", outcome: { status: "declined" } });
    expect(m.getRoom(code)!.guest).toBeNull();
    expect(m.requestJoin("G2", code, "G2").ok).toBe(true);
  });

  it("only the host can decide", () => {
    const { code } = m.createRoom("H", "H");
    m.requestJoin("G", code, "G");
    expect(m.decide("G", true)).toMatchObject({ ok: false, error: "NOT_HOST" });
    expect(m.decide("nobody", true)).toMatchObject({ ok: false, error: "NOT_HOST" });
  });

  it("rejects unknown codes", () => {
    expect(m.requestJoin("G", "ZZZZZZ", "G")).toMatchObject({ ok: false, error: "ROOM_NOT_FOUND" });
    expect(m.requestJoin("G", "bad", "G")).toMatchObject({ ok: false, error: "ROOM_NOT_FOUND" });
  });

  it("full room: third player gets ROOM_FULL", () => {
    const { code } = startGame();
    expect(m.requestJoin("X3", code, "x")).toMatchObject({ ok: false, error: "ROOM_FULL" });
  });

  it("second requester while one is pending gets ROOM_BUSY", () => {
    const { code } = m.createRoom("H", "H");
    m.requestJoin("G1", code, "a");
    expect(m.requestJoin("G2", code, "b")).toMatchObject({ ok: false, error: "ROOM_BUSY" });
  });

  it("join request expires after 60s", () => {
    const { code } = m.createRoom("H", "H");
    m.requestJoin("G", code, "G");
    t += JOIN_REQUEST_TTL_MS - 1;
    m.sweep();
    expect(m.getRoom(code)!.pending).not.toBeNull();
    t += 1;
    m.sweep();
    expect(m.getRoom(code)!.pending).toBeNull();
    expect(notices).toContainEqual({ type: "outcome", socketId: "G", outcome: { status: "expired" } });
    expect(m.decide("H", true)).toMatchObject({ ok: false });
  });

  it("pending request is withdrawn if the guest disconnects", () => {
    const { code } = m.createRoom("H", "H");
    m.requestJoin("G", code, "G");
    m.disconnect("G");
    expect(m.getRoom(code)!.pending).toBeNull();
  });
});

describe("gameplay", () => {
  it("validates player, turn and cell", () => {
    startGame();
    expect(m.move("G", 0)).toMatchObject({ ok: false, error: "NOT_YOUR_TURN" });
    expect(m.move("stranger", 0)).toMatchObject({ ok: false, error: "NOT_IN_ROOM" });
    expect(m.move("H", 0).ok).toBe(true);
    expect(m.move("G", 0)).toMatchObject({ ok: false, error: "CELL_TAKEN" });
    expect(m.move("G", 99)).toMatchObject({ ok: false, error: "OUT_OF_RANGE" });
  });

  it("cannot move before a guest is accepted", () => {
    m.createRoom("H", "H");
    expect(m.move("H", 0)).toMatchObject({ ok: false, error: "GAME_NOT_STARTED" });
  });

  it("records a win in the score and blocks further moves", () => {
    const { code } = startGame();
    for (const [s, c] of [["H", 0], ["G", 3], ["H", 1], ["G", 4], ["H", 2]] as const) m.move(s, c);
    const v = m.viewFor(m.getRoom(code)!, "host");
    expect(v.status).toBe("finished");
    expect(v.winner).toBe("X");
    expect(v.winLine).toEqual([0, 1, 2]);
    expect(v.score).toEqual({ X: 1, O: 0, draws: 0 });
    expect(m.move("G", 8)).toMatchObject({ ok: false, error: "GAME_OVER" });
  });

  it("rematch needs both players and alternates the first mover; score persists", () => {
    const { code } = startGame();
    for (const [s, c] of [["H", 0], ["G", 3], ["H", 1], ["G", 4], ["H", 2]] as const) m.move(s, c);
    expect(m.rematch("H").ok).toBe(true);
    expect(m.getRoom(code)!.status).toBe("finished"); // still waiting for guest
    expect(m.viewFor(m.getRoom(code)!, "guest").rematch).toEqual({ you: false, opponent: true });
    m.rematch("G");
    const v = m.viewFor(m.getRoom(code)!, "host");
    expect(v.status).toBe("playing");
    expect(v.turn).toBe("O"); // alternated
    expect(v.board.every((c) => c === null)).toBe(true);
    expect(v.score.X).toBe(1);
    expect(m.move("H", 0)).toMatchObject({ ok: false, error: "NOT_YOUR_TURN" });
    expect(m.move("G", 0).ok).toBe(true);
  });

  it("rematch is refused mid-game", () => {
    startGame();
    expect(m.rematch("H")).toMatchObject({ ok: false });
  });
});

describe("disconnect & reconnection", () => {
  it("reconnect within grace restores the seat", () => {
    const { code, hostToken } = startGame();
    m.move("H", 4);
    m.disconnect("H");
    const gv = m.viewFor(m.getRoom(code)!, "guest");
    expect(gv.opponent).toEqual({ name: "Hosty", connected: false, graceEndsAt: t + RECONNECT_GRACE_MS });

    t += RECONNECT_GRACE_MS - 1000;
    m.sweep();
    const r = m.resume("H2", code, hostToken);
    expect(r.ok).toBe(true);
    expect(r.ok && r.view.board[4]).toBe("X");
    expect(r.ok && r.view.you.isHost).toBe(true);
    expect(m.viewFor(m.getRoom(code)!, "guest").opponent?.connected).toBe(true);
    t += RECONNECT_GRACE_MS * 2;
    m.sweep();
    expect(m.getRoom(code)).toBeDefined(); // nobody is disconnected any more
  });

  it("after the grace period the opponent is told and the room closes", () => {
    const { code, hostToken } = startGame();
    m.disconnect("H");
    t += RECONNECT_GRACE_MS;
    m.sweep();
    expect(notices).toContainEqual({ type: "gone", socketId: "G" });
    expect(m.getRoom(code)).toBeUndefined();
    expect(m.resume("H2", code, hostToken)).toMatchObject({ ok: false, error: "ROOM_NOT_FOUND" });
  });

  it("wrong token cannot take a seat", () => {
    const { code } = startGame();
    expect(m.resume("evil", code, "nope")).toMatchObject({ ok: false, error: "BAD_TOKEN" });
    expect(m.resume("evil", code, undefined)).toMatchObject({ ok: false, error: "BAD_TOKEN" });
  });

  it("resuming on the same, still-connected socket does not close the room", () => {
    const { code, hostToken } = startGame();
    expect(m.resume("H", code, hostToken).ok).toBe(true);
    expect(m.getRoom(code)).toBeDefined();
  });

  it("a new socket takes over a seat (refresh before the old socket dropped)", () => {
    const { code, hostToken } = startGame();
    expect(m.resume("H-new", code, hostToken).ok).toBe(true);
    m.disconnect("H"); // old socket finally drops: must not flag the seat as disconnected
    expect(m.viewFor(m.getRoom(code)!, "guest").opponent?.connected).toBe(true);
    expect(m.move("H-new", 0).ok).toBe(true);
  });

  it("leave closes the room and notifies the opponent", () => {
    const { code } = startGame();
    m.leave("G");
    expect(notices).toContainEqual({ type: "gone", socketId: "H" });
    expect(m.getRoom(code)).toBeUndefined();
  });
});

describe("expiry", () => {
  it("deletes rooms after 30 minutes of inactivity", () => {
    const { code } = startGame();
    t += ROOM_IDLE_TTL_MS - 1;
    m.sweep();
    expect(m.getRoom(code)).toBeDefined();
    t += 1;
    m.sweep();
    expect(m.getRoom(code)).toBeUndefined();
    expect(notices).toContainEqual({ type: "evict", socketId: "H" });
  });

  it("activity resets the idle timer", () => {
    const { code } = startGame();
    t += ROOM_IDLE_TTL_MS - 1000;
    m.move("H", 0);
    t += ROOM_IDLE_TTL_MS - 1000;
    m.sweep();
    expect(m.getRoom(code)).toBeDefined();
  });

  it("a host who never returns closes an empty waiting room", () => {
    const { code } = m.createRoom("H", "H");
    m.disconnect("H");
    t += RECONNECT_GRACE_MS;
    m.sweep();
    expect(m.getRoom(code)).toBeUndefined();
  });
});

describe("snakes & ladders rooms", () => {
  let dice: number[];
  beforeEach(() => {
    dice = [];
    m = new RoomManager({ now: () => t, notify: (n) => notices.push(n), rollDie: () => dice.shift() ?? 2 });
  });

  function startSnakes() {
    const { code } = m.createRoom("H", "Hosty", "snakes");
    m.requestJoin("G", code, "Guesty");
    m.decide("H", true);
    return code;
  }

  it("defaults to tic-tac-toe; unknown game types fall back to it", () => {
    expect(m.getRoom(m.createRoom("A", "a").code)!.gameType).toBe("tictactoe");
    expect(m.getRoom(m.createRoom("B", "b", "chess").code)!.gameType).toBe("tictactoe");
  });

  it("starts a snakes game with both pawns off-board and host to roll", () => {
    const code = startSnakes();
    const v = m.viewFor(m.getRoom(code)!, "guest");
    expect(v.gameType).toBe("snakes");
    expect(v.snl).toEqual({ pos: { X: 0, O: 0 }, lastRoll: null });
    expect(v.turn).toBe("X");
  });

  it("the server rolls: turn order is enforced and positions update", () => {
    const code = startSnakes();
    dice.push(3, 5);
    expect(m.roll("G")).toMatchObject({ ok: false, error: "NOT_YOUR_TURN" });
    expect(m.roll("H").ok).toBe(true);
    expect(m.roll("G").ok).toBe(true);
    const v = m.viewFor(m.getRoom(code)!, "host");
    expect(v.snl!.pos).toEqual({ X: 3, O: 5 });
    expect(v.turn).toBe("X");
    expect(v.snl!.lastRoll).toMatchObject({ mark: "O", die: 5 });
  });

  it("tic-tac-toe moves are refused in a snakes room, and rolls in a tic-tac-toe room", () => {
    startSnakes();
    expect(m.move("H", 0)).toMatchObject({ ok: false, error: "INVALID_REQUEST" });
    m.createRoom("A", "a");
    expect(m.roll("A")).toMatchObject({ ok: false });
  });

  it("cannot roll before a guest is accepted", () => {
    m.createRoom("H", "H", "snakes");
    expect(m.roll("H")).toMatchObject({ ok: false, error: "GAME_NOT_STARTED" });
  });

  it("a win scores for the winner; rematch swaps first mover and resets pawns", () => {
    const code = startSnakes();
    // X: 1(->38)... shortcut by editing state: put X at 97 and roll 3
    m.getRoom(code)!.snl.pos.X = 97;
    dice.push(3);
    m.roll("H");
    let v = m.viewFor(m.getRoom(code)!, "host");
    expect(v.status).toBe("finished");
    expect(v.winner).toBe("X");
    expect(v.score).toEqual({ X: 1, O: 0, draws: 0 });
    expect(m.roll("G")).toMatchObject({ ok: false, error: "GAME_OVER" });

    m.rematch("H");
    m.rematch("G");
    v = m.viewFor(m.getRoom(code)!, "host");
    expect(v.status).toBe("playing");
    expect(v.turn).toBe("O");
    expect(v.snl!.pos).toEqual({ X: 0, O: 0 });
    expect(v.snl!.lastRoll).toBeNull();
    expect(v.score.X).toBe(1);
  });

  it("reconnect restores the snakes position", () => {
    const code = startSnakes();
    dice.push(6);
    m.roll("H");
    const room = m.getRoom(code)!;
    const hostToken = room.host.token;
    m.disconnect("H");
    const r = m.resume("H2", code, hostToken);
    expect(r.ok && r.view.snl?.pos.X).toBe(6);
  });
});

describe("ludo rooms", () => {
  let dice: number[];
  beforeEach(() => {
    dice = [];
    m = new RoomManager({ now: () => t, notify: (n) => notices.push(n), rollDie: () => dice.shift() ?? 3 });
  });
  function startLudo() {
    const { code } = m.createRoom("H", "Hosty", "ludo");
    m.requestJoin("G", code, "Guesty");
    m.decide("H", true);
    return code;
  }

  it("creates a ludo room with all tokens in the yard and host to roll", () => {
    const code = startLudo();
    const v = m.viewFor(m.getRoom(code)!, "guest");
    expect(v.gameType).toBe("ludo");
    expect(v.ludo!.tokens.X).toEqual([-1, -1, -1, -1]);
    expect(v.ludo!.phase).toBe("roll");
    expect(v.turn).toBe("X");
    expect(v.snl).toBeNull();
  });

  it("roll -> pick flow, turn and phase rules, and rolls don't consume dice when rejected", () => {
    const code = startLudo();
    dice.push(6, 4);
    expect(m.roll("G")).toMatchObject({ ok: false, error: "NOT_YOUR_TURN" });
    expect(dice).toEqual([6, 4]); // untouched
    expect(m.roll("H").ok).toBe(true); // 6: choice among 4 yard tokens
    expect(m.viewFor(m.getRoom(code)!, "host").ludo!.phase).toBe("move");
    expect(m.roll("H")).toMatchObject({ ok: false, error: "INVALID_REQUEST" }); // must pick first
    expect(dice).toEqual([4]);
    expect(m.pick("G", 0)).toMatchObject({ ok: false, error: "NOT_YOUR_TURN" });
    expect(m.pick("H", 9)).toMatchObject({ ok: false, error: "INVALID_REQUEST" });
    expect(m.pick("H", 1).ok).toBe(true);
    const v = m.viewFor(m.getRoom(code)!, "host");
    expect(v.ludo!.tokens.X).toEqual([-1, 0, -1, -1]);
    expect(v.turn).toBe("X"); // extra turn after a 6
  });

  it("dice rolls / picks are refused in other games", () => {
    m.createRoom("A", "a");
    expect(m.roll("A")).toMatchObject({ ok: false });
    expect(m.pick("A", 0)).toMatchObject({ ok: false });
    startLudo();
    expect(m.move("H", 0)).toMatchObject({ ok: false });
  });

  it("a win scores, blocks further play, and rematch resets the board with the other player first", () => {
    const code = startLudo();
    const room = m.getRoom(code)!;
    room.ludo.tokens.X = [56, 56, 56, 53];
    dice.push(3);
    m.roll("H");
    let v = m.viewFor(room, "host");
    expect(v.status).toBe("finished");
    expect(v.winner).toBe("X");
    expect(v.score.X).toBe(1);
    expect(m.roll("G")).toMatchObject({ ok: false, error: "GAME_OVER" });
    m.rematch("H");
    m.rematch("G");
    v = m.viewFor(room, "host");
    expect(v.turn).toBe("O");
    expect(v.ludo!.tokens.X).toEqual([-1, -1, -1, -1]);
  });

  it("reconnect restores ludo state", () => {
    const code = startLudo();
    dice.push(6);
    m.roll("H");
    const token = m.getRoom(code)!.host.token;
    m.disconnect("H");
    const r = m.resume("H2", code, token);
    expect(r.ok && r.view.ludo?.phase).toBe("move");
  });
});

describe("dino race rooms", () => {
  beforeEach(() => {
    m = new RoomManager({ now: () => t, notify: (n) => notices.push(n), makeSeed: () => 1234 });
  });
  function startDino() {
    const { code } = m.createRoom("H", "Hosty", "dino");
    m.requestJoin("G", code, "Guesty");
    m.decide("H", true);
    return code;
  }
  const countStates = () => notices.filter((n) => n.type === "state").length;

  it("starts in a countdown with both runners at 0 and the same seed for both", () => {
    const code = startDino();
    const hv = m.viewFor(m.getRoom(code)!, "host");
    const gv = m.viewFor(m.getRoom(code)!, "guest");
    expect(hv.gameType).toBe("dino");
    expect(hv.dino).toMatchObject({ seed: 1234, phase: "countdown" });
    expect(hv.dino!.players.X.x).toBe(0);
    expect(gv.dino!.seed).toBe(hv.dino!.seed);
    expect(hv.ludo).toBeNull();
  });

  it("ticks produce lightweight snapshots; GO and the finish send full state", () => {
    const code = startDino();
    notices.length = 0;
    m.tick(0.5);
    expect(notices.at(-1)).toEqual({ type: "tick", code });
    const before = countStates();
    m.tick(3.2); // countdown ends -> full state once
    expect(countStates()).toBe(before + 1);
    expect(m.getRoom(code)!.dino.phase).toBe("running");
    m.tick(0.5);
    expect(notices.at(-1)).toEqual({ type: "tick", code });
  });

  it("inputs move the right runner; unrelated sockets are ignored", () => {
    const code = startDino();
    m.tick(4); // start the race
    m.dinoJump("G");
    m.tick(0.2);
    const v = m.viewFor(m.getRoom(code)!, "host");
    expect(v.dino!.players.O.y).toBeGreaterThan(0);
    expect(v.dino!.players.X.y).toBe(0);
    m.dinoJump("stranger");
    m.dinoDuck("H", true);
    expect(m.getRoom(code)!.dino.players.X.duck).toBe(true);
  });

  it("pauses while a player is disconnected and resumes when they return", () => {
    const code = startDino();
    m.tick(4);
    const token = m.getRoom(code)!.guest!.token;
    m.disconnect("G");
    const x = m.getRoom(code)!.dino.players.X.x;
    m.tick(1);
    expect(m.getRoom(code)!.dino.players.X.x).toBe(x);
    m.resume("G2", code, token);
    m.tick(0.5);
    expect(m.getRoom(code)!.dino.players.X.x).toBeGreaterThan(x);
  });

  it("finishing scores the winner, ends the race, and rematch starts a fresh countdown", () => {
    const code = startDino();
    m.tick(4);
    const room = m.getRoom(code)!;
    room.dino.course = []; room.dino.boxes = []; // clear the way
    room.dino.players.O.x = 19_990;
    m.tick(0.1);
    const v = m.viewFor(room, "host");
    expect(v.status).toBe("finished");
    expect(v.winner).toBe("O");
    expect(v.score.O).toBe(1);
    m.dinoJump("H"); // ignored after the race
    m.rematch("H"); m.rematch("G");
    const v2 = m.viewFor(room, "host");
    expect(v2.status).toBe("playing");
    expect(v2.dino).toMatchObject({ phase: "countdown" });
    expect(v2.dino!.players.O.x).toBe(0);
    expect(v2.score.O).toBe(1);
  });

  it("dice/board actions are refused in a dino room", () => {
    startDino();
    expect(m.roll("H")).toMatchObject({ ok: false });
    expect(m.move("H", 0)).toMatchObject({ ok: false });
    expect(m.pick("H", 0)).toMatchObject({ ok: false });
  });

  it("ticking doesn't affect other game types", () => {
    const { code } = m.createRoom("A", "a");
    m.requestJoin("B", code, "b"); m.decide("A", true);
    notices.length = 0;
    m.tick(1);
    expect(notices).toHaveLength(0);
  });
});

describe("peek: joiner learns the host's game from the code", () => {
  it("reports the game type, host name and whether the room is full", () => {
    const dino = m.createRoom("A", "Alice", "dino").code;
    const ludo = m.createRoom("B", "Bob", "ludo").code;
    const ttt = m.createRoom("C", "Cy").code;
    expect(m.peek(dino)).toEqual({ ok: true, game: "dino", hostName: "Alice", full: false });
    expect(m.peek(ludo.toLowerCase())).toEqual({ ok: true, game: "ludo", hostName: "Bob", full: false }); // case-insensitive
    expect(m.peek(ttt)).toMatchObject({ game: "tictactoe" });
    m.requestJoin("G", dino, "G"); m.decide("A", true);
    expect(m.peek(dino)).toMatchObject({ full: true });
  });
  it("unknown or malformed codes are 'not found'", () => {
    expect(m.peek("ZZZZZZ")).toMatchObject({ ok: false, error: "ROOM_NOT_FOUND" });
    expect(m.peek("nope")).toMatchObject({ ok: false, error: "ROOM_NOT_FOUND" });
    expect(m.peek(undefined)).toMatchObject({ ok: false, error: "ROOM_NOT_FOUND" });
  });
  it("has no side effects: no pending request, no seat taken", () => {
    const { code } = m.createRoom("A", "Alice", "snakes");
    m.peek(code); m.peek(code);
    expect(m.getRoom(code)!.pending).toBeNull();
    expect(m.getRoom(code)!.guest).toBeNull();
  });
  it("the join request also tells the joiner the game straight away", () => {
    const { code } = m.createRoom("A", "Alice", "ludo");
    expect(m.requestJoin("G", code, "G")).toEqual({ ok: true, code, game: "ludo" });
  });
});

describe("open games list (one shared link)", () => {
  it("lists rooms waiting for a player, newest first, without the asker's own room or full rooms", () => {
    const a = m.createRoom("H1", "Ann", "snakes").code;
    const b = m.createRoom("H2", "Ben", "tanks").code;
    expect(m.listOpen("G").map((r) => [r.code, r.game, r.hostName, r.busy])).toEqual([[b, "tanks", "Ben", false], [a, "snakes", "Ann", false]]);
    expect(m.listOpen("H2").map((r) => r.code)).toEqual([a]);
    m.requestJoin("G", a, "Gus");
    expect(m.listOpen("X").find((r) => r.code === a)?.busy).toBe(true);
    m.decide("H1", true);
    expect(m.listOpen("X").map((r) => r.code)).toEqual([b]); // started games disappear
  });
});
