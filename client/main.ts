// Client app. The server is authoritative: we only send intents (create, join,
// move, ...) and render whatever RoomView the server pushes back.
import { io, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "../shared/events";
import type { Board, GameType, Mark, RoomView } from "../shared/types";
import { BOARD_SIZE, LADDERS, SNAKES, squareToGrid } from "../shared/snakes";
import { announce, copyText, h, qrDataUrl, sv } from "./util";
import { ludoBoard, describe as describeToken } from "./ludoBoard";
import { H as DINO_H_LOGICAL, W as DINO_W_LOGICAL, drawRace, readTheme, type Snap, type Theme } from "./dinoRender";
import { generateCourse, type Course } from "../shared/dino";

const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io();

// ---------- state ----------
const SESSION_KEY = "ttt-session"; // sessionStorage: survives refresh, not a new tab
interface Session { code: string; token: string; joinUrl?: string }

const st = {
  view: null as RoomView | null,
  joinUrl: "",
  qr: "",
  connected: false,
  joining: false, // guest has asked to join and is waiting for the host
  notice: null as { text: string; kind: "error" | "info" } | null,
  name: "",
  codeInput: (/^\/join\/([A-Za-z0-9]+)/.exec(location.pathname)?.[1] ?? "").toUpperCase(),
  hideResult: false,
  prevBoard: null as Board | null,
  prevPos: null as Record<Mark, number> | null, // snakes: where pawns were last render (for animation)
  prevRollKey: "",
  dinoSnap: null as Snap | null, // dino race: latest server snapshot + arrival time
  prevTokens: null as Record<Mark, number[]> | null, // ludo: token positions at last render (for animation)
  game: "tictactoe" as GameType, // host's choice on the home screen
  peek: null as { code: string; game: GameType; hostName: string; full: boolean } | null, // the room the typed code points at
  joinGame: null as GameType | null, // game of the room we've asked to join
  lastAnnounce: "",
  busy: false,
};

const saveSession = (s: Session) => sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
const loadSession = (): Session | null => {
  try { return JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "null"); } catch { return null; }
};
const clearSession = () => sessionStorage.removeItem(SESSION_KEY);

function setNotice(text: string | null, kind: "error" | "info" = "error") {
  st.notice = text ? { text, kind } : null;
}

function goHome(message?: string, kind: "error" | "info" = "info") {
  clearSession();
  st.view = null; st.joining = false; st.peek = null; st.joinGame = null; st.codeInput = ""; st.prevBoard = null; st.prevPos = null; st.prevTokens = null; st.dinoSnap = null; st.prevRollKey = ""; st.hideResult = false; st.qr = "";
  setNotice(message ?? null, kind);
  history.replaceState(null, "", "/");
  render();
}

// ---------- socket wiring ----------
socket.on("connect", () => {
  st.connected = true;
  const s = loadSession();
  if (s) {
    socket.emit("room:resume", { code: s.code, token: s.token }, (r) => {
      if (r.ok) { applyView(r.view, r.joinUrl); }
      else goHome("That game has ended.", "info");
    });
  } else if (st.joining) {
    st.joining = false; // a pending request does not survive a dropped connection
    setNotice("Connection lost while waiting. Please try joining again.");
  } else {
    maybePeek(); // arrived via a /join/CODE link or QR: show the host's game right away
  }
  render();
});
socket.on("disconnect", () => { st.connected = false; render(); });

socket.on("game:state", (v) => applyView(v));
// Real-time dino snapshots only update data: the canvas loop draws them (no DOM re-render, no focus loss).
socket.on("dino:tick", (view) => { st.dinoSnap = { view, at: performance.now() }; });
socket.on("join:outcome", (o) => {
  st.joining = false;
  if (o.status === "accepted") {
    saveSession({ code: o.view.code, token: o.token });
    applyView(o.view);
  } else {
    setNotice(o.status === "declined" ? "The host declined your request. Maybe next time!" : "Your request timed out. Ask the host to try again.", "info");
    render();
  }
});
socket.on("opponent:gone", () => goHome("Your opponent left or didn't come back in time.", "info"));

function applyView(v: RoomView, joinUrl?: string) {
  const wasFinished = st.view?.status === "finished";
  if (joinUrl && joinUrl !== st.joinUrl) { st.joinUrl = joinUrl; st.qr = ""; }
  if (v.status !== "finished" || !wasFinished) st.hideResult = false;
  if (!st.qr && st.joinUrl && v.you.isHost) qrDataUrl(st.joinUrl).then((u) => { st.qr = u; render(); });
  announceChange(v);
  st.view = v;
  setNotice(null);
  render();
  st.prevBoard = v.board.slice();
  st.prevPos = v.snl ? { ...v.snl.pos } : null;
  if (v.dino) st.dinoSnap = { view: v.dino, at: performance.now() };
  st.prevTokens = v.ludo ? { X: v.ludo.tokens.X.slice(), O: v.ludo.tokens.O.slice() } : null;
  st.prevRollKey = rollKey(v);
}
const rollKey = (v: RoomView) => JSON.stringify(v.snl?.lastRoll ?? v.ludo?.lastEvent ?? null);

function announceChange(v: RoomView) {
  const msg = statusText(v) + (v.winner ? " " + resultText(v) : "");
  if (msg !== st.lastAnnounce) { st.lastAnnounce = msg; announce(msg); }
}

// ---------- actions ----------
function createGame() {
  if (st.busy) return;
  st.busy = true;
  socket.emit("room:create", { name: st.name, game: st.game }, (r) => {
    st.busy = false;
    if (!r.ok) { setNotice(r.message); return render(); }
    saveSession({ code: r.code, token: r.token });
    applyView(r.view, r.joinUrl);
  });
}

/** Ask the server which game a fully-typed code belongs to, so this screen can show (and lock to) the host's game. */
let peekSeq = 0;
function maybePeek() {
  const code = st.codeInput.trim();
  if (code.length !== 6) {
    if (st.peek) { st.peek = null; render(); }
    return;
  }
  if (st.peek?.code === code || !st.connected || st.view || st.joining) return;
  const seq = ++peekSeq;
  socket.emit("room:peek", { code }, (r) => {
    if (seq !== peekSeq || st.view || st.joining) return; // stale answer: the code was edited meanwhile
    if (r.ok) {
      st.peek = { code, game: r.game, hostName: r.hostName, full: r.full };
      setNotice(r.full ? "That game already has two players." : null);
    } else {
      st.peek = null;
      setNotice(r.message);
    }
    render();
  });
}

function joinGame() {
  const code = st.codeInput.trim();
  if (code.length < 6) { setNotice("Enter the 6-character game code."); return render(); }
  socket.emit("room:join", { code, name: st.name }, (r) => {
    if (!r.ok) { setNotice(r.message); return render(); }
    setNotice(null);
    st.joinGame = r.game;
    st.joining = true;
    render();
  });
}

function cancelJoin() {
  // Reconnecting drops the pending request on the server.
  st.joining = false;
  socket.disconnect().connect();
  render();
}

const decide = (accept: boolean) => socket.emit("join:decide", { accept });
const play = (cell: number) => socket.emit("game:move", { cell }, (r) => { if (!r.ok) { setNotice(r.message); render(); } });
const rollDice = () => socket.emit("game:roll", (r) => { if (!r.ok) { setNotice(r.message); render(); } });
const pickToken = (token: number) => socket.emit("game:pick", { token }, (r) => { if (!r.ok) { setNotice(r.message); render(); } });
const rematch = () => socket.emit("game:rematch");
function leave() {
  socket.emit("room:leave");
  goHome();
}

// ---------- text helpers ----------
function statusText(v: RoomView): string {
  if (v.status === "waiting") return "Waiting for opponent…";
  if (v.opponent && !v.opponent.connected) return "Opponent disconnected — waiting…";
  if (v.winner === "draw") return "It's a draw.";
  if (v.winner) return v.winner === v.you.mark ? "You win!" : "You lose.";
  if (v.gameType === "snakes") return v.turn === v.you.mark ? "Your turn — roll the dice" : "Opponent's turn";
  if (v.gameType === "dino") return v.dino?.phase === "countdown" ? "Get ready…" : "Race! Jump and duck";
  if (v.gameType === "ludo")
    return v.turn !== v.you.mark ? "Opponent's turn" : v.ludo?.phase === "move" ? "Your turn — pick a token" : "Your turn — roll the dice";
  return v.turn === v.you.mark ? `Your turn (${v.you.mark})` : "Opponent's turn";
}
function resultText(v: RoomView) {
  return v.winner === "draw" ? "Draw" : v.winner === v.you.mark ? "You win" : "You lose";
}

const secondsLeft = (ts: number) => Math.max(0, Math.ceil((ts - Date.now()) / 1000));

// ---------- rendering ----------
const app = document.getElementById("app")!;

function render() {
  // Keep keyboard focus on the same board cell / input across re-renders.
  const active = document.activeElement as HTMLElement | null;
  const focusKey = active?.dataset?.focus;
  const caret = active instanceof HTMLInputElement ? [active.selectionStart, active.selectionEnd] : null;

  app.replaceChildren(...screen());

  const again = focusKey ? (app.querySelector(`[data-focus="${focusKey}"]`) as HTMLElement | null) : null;
  if (again && !(again as HTMLButtonElement).disabled) {
    again.focus();
    // a re-created input would otherwise put the caret at the start
    if (caret && again instanceof HTMLInputElement) again.setSelectionRange(caret[0], caret[1]);
  }
}

function screen(): Node[] {
  const v = st.view;
  if (!v) return [st.joining ? joiningScreen() : homeScreen()];
  const nodes: Node[] = [];
  if (v.status === "waiting") nodes.push(waitingScreen(v));
  else nodes.push(gameScreen(v));
  if (v.pendingRequest) nodes.push(approvalOverlay(v));
  if (v.status === "finished" && !st.hideResult) nodes.push(resultOverlay(v));
  return nodes;
}

const noticeEl = () =>
  st.notice ? h("div", { class: `notice ${st.notice.kind === "info" ? "info" : ""}`, role: "alert" }, st.notice.text) : null;

function homeScreen() {
  const nameInput = h("input", {
    id: "name", type: "text", maxlength: 16, autocomplete: "nickname", placeholder: "Player",
    "data-focus": "name", value: st.name,
    onInput: (e: Event) => { st.name = (e.target as HTMLInputElement).value; },
  });
  const codeInput = h("input", {
    id: "code", class: "code", type: "text", maxlength: 6, inputmode: "text", autocomplete: "off",
    autocapitalize: "characters", spellcheck: "false", placeholder: "ABC123", "data-focus": "code",
    "aria-label": "Game code", value: st.codeInput,
    onInput: (e: Event) => {
      const el = e.target as HTMLInputElement;
      el.value = el.value.toUpperCase();
      st.codeInput = el.value;
      if (st.notice) { setNotice(null); render(); } // clear stale "not found" while typing
      maybePeek();
    },
    onKeydown: (e: Event) => { if ((e as KeyboardEvent).key === "Enter") joinGame(); },
  });
  return h("section", { class: "card", "aria-labelledby": "title" },
    h("h1", { id: "title" }, "LAN Games"),
    h("p", { class: "muted" }, "Play a friend on the same Wi-Fi. No account needed."),
    noticeEl(),
    h("label", {}, "Your name (optional)", nameInput),
    gamePicker(),
    h("button", { class: "primary", onClick: createGame }, "Create Game"),
    h("div", { class: "divider" }, "or join a game"),
    h("label", {}, "Game code", codeInput),
    st.peek && !st.peek.full
      ? h("p", { class: "peek-banner", role: "status" }, `${GAME_ICONS[st.peek.game]} ${GAME_NAMES[st.peek.game]} — hosted by ${st.peek.hostName}`)
      : null,
    h("button", { onClick: joinGame }, st.peek && !st.peek.full ? `Join ${GAME_NAMES[st.peek.game]}` : "Join"),
    !st.connected && h("p", { class: "muted small" }, "Connecting to server…"),
  );
}

const GAME_NAMES: Record<GameType, string> = { tictactoe: "Tic-Tac-Toe", snakes: "Snakes & Ladders", ludo: "Ludo", dino: "Dino Race" };
const GAME_ICONS: Record<GameType, string> = { tictactoe: "❌⭕", snakes: "🐍🪜", ludo: "🎲🏠", dino: "🦖💨" };

function gamePicker() {
  // Once a full code is typed (or arrived via a join link) the host's game is shown and locked.
  const locked = st.peek && !st.peek.full ? st.peek : null;
  const selected = locked ? locked.game : st.game;
  const opts = (Object.keys(GAME_NAMES) as GameType[]).map((g) =>
    h("button", {
      type: "button", role: "radio", class: `seg ${selected === g ? "selected" : ""}`, "aria-checked": selected === g,
      disabled: !!locked, "data-focus": `game-${g}`,
      onClick: () => { st.game = g; render(); },
    }, h("span", { class: "seg-icon", "aria-hidden": "true" }, GAME_ICONS[g]), GAME_NAMES[g]));
  return h("div", { class: "picker" },
    h("span", { class: "picker-label", id: "pick" }, locked ? `Game chosen by ${locked.hostName} (the host)` : "Choose a game to host"),
    h("div", { class: "seg-group", role: "radiogroup", "aria-labelledby": "pick" }, ...opts));
}

function joiningScreen() {
  return h("section", { class: "card", "aria-live": "polite" },
    h("div", { class: "spinner", "aria-hidden": "true" }),
    h("h2", {}, "Waiting for the host…"),
    st.joinGame ? h("p", { class: "peek-banner" }, `${GAME_ICONS[st.joinGame]} ${GAME_NAMES[st.joinGame]}`) : null,
    h("p", { class: "muted" }, `Asked to join ${st.codeInput}. The host needs to accept (up to 60 seconds).`),
    h("button", { onClick: cancelJoin }, "Cancel"),
  );
}

function waitingScreen(v: RoomView) {
  const copyBtn = h("button", { class: "primary" }, "Copy link");
  copyBtn.addEventListener("click", async () => {
    const ok = await copyText(st.joinUrl);
    copyBtn.textContent = ok ? "Copied!" : "Press and hold the link to copy";
    setTimeout(() => (copyBtn.textContent = "Copy link"), 2000);
  });
  return h("section", { class: "card", "aria-labelledby": "wt" },
    h("h2", { id: "wt" }, "Share this game"),
    h("p", { class: "muted" }, `${GAME_ICONS[v.gameType]} ${GAME_NAMES[v.gameType]}`),
    h("div", { class: "code-big", "aria-label": `Game code ${v.code.split("").join(" ")}` }, v.code),
    st.qr ? h("img", { class: "qr", src: st.qr, alt: `QR code for ${st.joinUrl}` }) : null,
    h("p", { class: "link-box" }, st.joinUrl),
    copyBtn,
    h("div", { class: "spinner", "aria-hidden": "true" }),
    h("p", { class: "muted" }, "Waiting for opponent…"),
    h("button", { class: "danger", onClick: leave }, "Cancel game"),
  );
}

const MARK_CLASS: Record<Mark, string> = { X: "x", O: "o" };

function gameScreen(v: RoomView) {
  const myTurn = v.status === "playing" && v.turn === v.you.mark && !!v.opponent?.connected;
  const oppDown = !!v.opponent && !v.opponent.connected;
  const dotClass = !st.connected ? "bad" : oppDown ? "warn" : "";
  const connText = !st.connected ? "Reconnecting…" : "Connected";

  const cells = v.board.map((m, i) => {
    const r = Math.floor(i / 3) + 1, c = (i % 3) + 1;
    const isNew = m && st.prevBoard && st.prevBoard[i] === null;
    const playable = myTurn && m === null;
    const btn = h("button", {
      class: ["cell", m ? MARK_CLASS[m] : "", playable ? "playable" : "", v.winLine?.includes(i) ? "win" : "", isNew ? "pop" : ""].filter(Boolean).join(" "),
      "data-focus": `cell-${i}`, "data-i": i,
      "aria-label": `Row ${r}, column ${c}, ${m ?? "empty"}`,
      "aria-disabled": playable ? undefined : "true", // stays focusable for keyboard/screen-reader users
      onClick: () => { if (playable) play(i); },
      onKeydown: (e: Event) => boardKey(e as KeyboardEvent, i),
    }, h("span", {}, m ?? ""));
    return btn;
  });

  const lineSvg = v.winLine ? winLineSvg(v.winLine) : null;
  const myScore = v.score[v.you.mark];
  const oppMark: Mark = v.you.mark === "X" ? "O" : "X";
  const snakes = v.gameType === "snakes";
  const ludo = v.gameType === "ludo";
  const dino = v.gameType === "dino";
  const glyph = (m: Mark) => (snakes || ludo || dino ? "●" : m); // pawns are coloured dots in snakes & ladders

  return h("section", { class: `card game ${dino ? "wide" : ""}`, "aria-label": GAME_NAMES[v.gameType] },
    h("div", { class: "status" },
      h("span", { id: "status-text" }, statusText(v),
        oppDown && v.opponent?.graceEndsAt ? h("span", { id: "grace", class: "small muted" }, ` (${secondsLeft(v.opponent.graceEndsAt)}s)`) : null),
      h("span", { class: "conn", title: connText }, h("span", { class: `dot ${dotClass}`, "aria-hidden": "true" }), connText),
    ),
    noticeEl(),
    h("div", { class: "players" },
      h("span", {}, h("b", { class: `mark-${MARK_CLASS[v.you.mark]}` }, glyph(v.you.mark)), ` ${v.you.name} (you)`),
      h("span", {}, `${v.opponent?.name ?? "Opponent"} `, h("b", { class: `mark-${MARK_CLASS[oppMark]}` }, glyph(oppMark))),
    ),
    snakes
      ? snakesBoard(v)
      : dino
        ? dinoStage(v)
        : ludo
        ? ludoBoard(v, st.prevTokens, v.turn === v.you.mark && v.ludo!.phase === "move" ? pickToken : null)
        : h("div", { class: "board-wrap" },
            h("div", { class: "board", role: "group", "aria-label": "Tic-tac-toe board" }, ...cells),
            lineSvg,
          ),
    snakes ? dicePanel(v) : null,
    ludo ? ludoPanel(v) : null,
    h("div", { class: "scoreboard", "aria-label": "Score" },
      h("div", {}, h("strong", {}, myScore), "You"),
      h("div", {}, h("strong", {}, v.score.draws), "Draws"),
      h("div", {}, h("strong", {}, v.score[oppMark]), "Opponent"),
    ),
    v.status === "finished" && st.hideResult ? h("div", { class: "row" }, rematchButton(v), h("button", { class: "danger", onClick: leave }, "Leave")) : null,
    v.status === "playing" ? h("button", { class: "danger", onClick: leave }, "Leave game") : null,
  );
}

// ---------- Snakes & Ladders ----------
/** Centre of a square in the 100x100 board space. Square 0 = the "start" spot just below square 1. */
function centre(n: number): [number, number] {
  if (n <= 0) return [5, 105];
  const { row, col } = squareToGrid(n);
  return [col * 10 + 5, (9 - row) * 10 + 5];
}

function snakesBoard(v: RoomView) {
  const svg = sv("svg", { viewBox: "-1 -1 102 112", class: "snl-board", role: "img",
    "aria-label": `Snakes and ladders board. You are on square ${v.snl!.pos[v.you.mark]}, opponent on ${v.snl!.pos[v.you.mark === "X" ? "O" : "X"]}.` });

  for (let n = 1; n <= BOARD_SIZE; n++) {
    const { row, col } = squareToGrid(n);
    const x = col * 10, y = (9 - row) * 10;
    svg.append(
      sv("rect", { x, y, width: 10, height: 10, class: `sq ${(row + col) % 2 ? "alt" : ""}` }),
      sv("text", { x: x + 1, y: y + 3.4, class: "sq-n" }, String(n)),
    );
  }
  svg.append(sv("text", { x: 12, y: 106, class: "start-label" }, "START"));

  for (const [b, t] of Object.entries(LADDERS)) svg.append(ladderSvg(centre(+b), centre(t)));
  for (const [hd, tl] of Object.entries(SNAKES)) svg.append(snakeSvg(centre(+hd), centre(tl)));

  // Pawns start where they were last render and glide to the new square (CSS transition).
  const pos = v.snl!.pos;
  (["X", "O"] as Mark[]).forEach((m, i) => {
    const place = (n: number) => { const [cx, cy] = centre(n); return `translate(${cx + (i ? 2.2 : -2.2)}px, ${cy}px)`; };
    const g = sv("g", { class: `pawn pawn-${MARK_CLASS[m]}` });
    g.style.transform = place(st.prevPos ? st.prevPos[m] : pos[m]);
    g.append(sv("circle", { r: 3.1, cx: 0, cy: 0 }), sv("circle", { r: 1.1, cx: -0.8, cy: -0.9, class: "shine" }));
    if (m === v.you.mark) g.append(sv("circle", { r: 4.3, class: "you-ring" }));
    svg.append(g);
    if (st.prevPos && st.prevPos[m] !== pos[m]) {
      requestAnimationFrame(() => requestAnimationFrame(() => { g.style.transform = place(pos[m]); }));
    }
  });
  return h("div", { class: "snl-wrap" }, svg);
}

function ladderSvg([x1, y1]: [number, number], [x2, y2]: [number, number]) {
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
  const px = (-dy / len) * 1.4, py = (dx / len) * 1.4; // perpendicular offset for the two rails
  const g = sv("g", { class: "ladder" });
  g.append(sv("line", { x1: x1 + px, y1: y1 + py, x2: x2 + px, y2: y2 + py }), sv("line", { x1: x1 - px, y1: y1 - py, x2: x2 - px, y2: y2 - py }));
  const rungs = Math.max(2, Math.floor(len / 4));
  for (let i = 1; i < rungs; i++) {
    const t = i / rungs;
    g.append(sv("line", { x1: x1 + dx * t + px, y1: y1 + dy * t + py, x2: x1 + dx * t - px, y2: y1 + dy * t - py, class: "rung" }));
  }
  return g;
}

function snakeSvg([x1, y1]: [number, number], [x2, y2]: [number, number]) {
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
  const nx = -dy / len, ny = dx / len;
  const waves = Math.max(1.5, len / 14), steps = 36;
  const pts: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, amp = 2.4 * Math.sin(Math.PI * t) + 0.6; // thicker wiggle in the middle
    const off = Math.sin(t * waves * Math.PI * 2) * amp;
    pts.push(`${(x1 + dx * t + nx * off).toFixed(2)},${(y1 + dy * t + ny * off).toFixed(2)}`);
  }
  return sv("g", { class: "snake" },
    sv("polyline", { points: pts.join(" ") }),
    sv("circle", { cx: x1, cy: y1, r: 1.9, class: "head" }),
    sv("circle", { cx: x1 - 0.6, cy: y1 - 0.5, r: 0.38, class: "eye" }),
    sv("circle", { cx: x1 + 0.6, cy: y1 - 0.5, r: 0.38, class: "eye" }),
  );
}

const DIE_FACES = ["⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];

function rollText(v: RoomView): string {
  const r = v.snl!.lastRoll;
  if (!r) return "Roll a 6-sided die. First to land exactly on 100 wins!";
  const who = r.mark === v.you.mark ? "You" : v.opponent?.name ?? "Opponent";
  const base = `${who} rolled a ${r.die}`;
  if (r.overshoot) return `${base} — needs an exact roll to reach 100, stays on ${r.from}`;
  if (r.jump === "snake") return `${base} — 🐍 snake! Slid from ${r.landed} down to ${r.to}`;
  if (r.jump === "ladder") return `${base} — 🪜 ladder! Climbed from ${r.landed} up to ${r.to}`;
  return `${base} → square ${r.to}`;
}

function dicePanel(v: RoomView) {
  const r = v.snl!.lastRoll;
  const myTurn = v.status === "playing" && v.turn === v.you.mark && !!v.opponent?.connected;
  const fresh = !!r && st.prevRollKey !== rollKey(v); // animate only a roll we haven't shown yet
  return h("div", { class: "dice-panel" },
    h("div", { class: `die ${fresh ? "rolling" : ""}`, "aria-hidden": "true" }, r ? DIE_FACES[r.die - 1] : "🎲"),
    h("div", { class: "dice-side" },
      h("p", { class: "roll-text" }, rollText(v)),
      v.status === "playing"
        ? h("button", { class: "primary roll-btn", disabled: !myTurn, "data-focus": "roll", onClick: rollDice }, myTurn ? "🎲 Roll dice" : "Waiting for opponent's roll…")
        : null,
    ),
  );
}

// ---------- Dino Race ----------
let theme: Theme | null = null;
let course: { seed: number; list: Course } | null = null;

function dinoStage(v: RoomView) {
  const canvas = h("canvas", { id: "dino-canvas", class: "dino-canvas", role: "img", "aria-label": "Dino race: two runners side by side. Jump over cacti and pits, duck under beams and mid-height birds, grab item boxes, first to the finish line wins." });
  canvas.addEventListener("pointerdown", (e) => { e.preventDefault(); sendJump(); }); // tap the track to jump
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());

  const active = v.status === "playing";
  const noMenu = (e: Event) => e.preventDefault();
  const fsSupported = !!document.documentElement.requestFullscreen;
  return h("div", { class: "dino-stage" },
    h("p", { class: "rotate-hint" }, "📱 Turn your phone sideways (or tap Fullscreen) for a much bigger track."),
    h("div", { class: "dino-wrap" }, canvas),
    h("div", { class: "dino-controls" },
      h("button", {
        class: "dino-btn duck", disabled: !active, onContextmenu: noMenu,
        onPointerdown: (e: Event) => { e.preventDefault(); setDuck("pointer", true); },
      }, "⬇ DUCK", h("small", {}, "hold")),
      h("button", { class: "primary dino-btn jump", disabled: !active, onPointerdown: (e: Event) => { e.preventDefault(); sendJump(); }, onContextmenu: noMenu }, "⬆ JUMP"),
      h("button", { id: "dino-item-btn", class: "dino-btn item", disabled: true, onPointerdown: (e: Event) => { e.preventDefault(); sendItem(); }, onContextmenu: noMenu }, "No item"),
    ),
    h("div", { class: "dino-meta" },
      h("p", { class: "muted small dino-hint" },
        "Jump (Space / ↑): cacti, pits, low birds. Duck (↓ hold): beams and mid-height birds. Mud slows you unless you jump over it. Grab ",
        h("b", {}, "? boxes"), " (some are up high!) and press ", h("b", {}, "E"), " to use ⚡ Turbo or 💣 Sabotage."),
      fsSupported ? h("button", { class: "fs-btn", onClick: toggleFullscreen }, "⛶ Fullscreen") : null,
    ),
  );
}

function toggleFullscreen() {
  if (document.fullscreenElement) { void document.exitFullscreen(); return; }
  // Fullscreen the whole page (not the stage), so it survives the app's re-renders.
  void document.documentElement.requestFullscreen().then(() => {
    // Best effort: a landscape lock gives a much bigger track on phones (not supported everywhere).
    (window.screen.orientation as unknown as { lock?: (o: string) => Promise<void> })?.lock?.("landscape").catch(() => {});
  }).catch(() => {});
}

const dinoActive = () => st.view?.gameType === "dino" && st.view.status === "playing";
let duckSources = { key: false, pointer: false };
let duckSent = false;
function sendJump() { if (dinoActive()) socket.emit("dino:jump"); }
function sendItem() { if (dinoActive()) socket.emit("dino:item"); }
function setDuck(src: "key" | "pointer", down: boolean) {
  duckSources[src] = down;
  const want = (duckSources.key || duckSources.pointer) && dinoActive();
  if (want !== duckSent) { duckSent = want; socket.emit("dino:duck", { down: want }); }
}

const JUMP_KEYS = new Set(["Space", "ArrowUp", "KeyW"]);
const ITEM_KEYS = new Set(["KeyE", "KeyF", "ShiftLeft", "ShiftRight", "Enter"]);
const DUCK_KEYS = new Set(["ArrowDown", "KeyS"]);
window.addEventListener("keydown", (e) => {
  if (!dinoActive()) return;
  if (JUMP_KEYS.has(e.code)) { e.preventDefault(); if (!e.repeat) sendJump(); }
  else if (DUCK_KEYS.has(e.code)) { e.preventDefault(); if (!e.repeat) setDuck("key", true); }
  else if (ITEM_KEYS.has(e.code)) { e.preventDefault(); if (!e.repeat) sendItem(); }
});
window.addEventListener("keyup", (e) => { if (DUCK_KEYS.has(e.code)) setDuck("key", false); });
// A held duck button may be removed by a re-render before its pointerup: release on the window instead.
const releasePointer = () => setDuck("pointer", false);
window.addEventListener("pointerup", releasePointer);
window.addEventListener("pointercancel", releasePointer);
window.addEventListener("blur", () => { setDuck("key", false); setDuck("pointer", false); });

/** The item button's label follows real-time snapshots (which don't trigger a DOM re-render). */
function syncItemButton(item: "turbo" | "sabotage" | null) {
  const btn = document.getElementById("dino-item-btn") as HTMLButtonElement | null;
  if (!btn || btn.dataset.item === String(item)) return; // also true again after a re-render makes a fresh button
  btn.dataset.item = String(item);
  btn.disabled = !item;
  btn.textContent = item === "turbo" ? "⚡ TURBO" : item === "sabotage" ? "💣 SABOTAGE" : "No item";
  btn.classList.toggle("ready", !!item);
}

let frame = 0;
function dinoLoop(now: number) {
  requestAnimationFrame(dinoLoop);
  const v = st.view;
  const canvas = document.getElementById("dino-canvas") as HTMLCanvasElement | null;
  if (!canvas || !v || v.gameType !== "dino" || !st.dinoSnap) return;

  // Crisp on high-DPI screens: backing store = CSS size x devicePixelRatio
  const cssW = canvas.clientWidth;
  if (!cssW) return;
  const dpr = window.devicePixelRatio || 1;
  const px = Math.round(cssW * dpr);
  if (canvas.width !== px) { canvas.width = px; canvas.height = Math.round((px * DINO_H_LOGICAL) / DINO_W_LOGICAL); }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(canvas.width / DINO_W_LOGICAL, 0, 0, canvas.width / DINO_W_LOGICAL, 0, 0);

  if (!theme || frame++ % 60 === 0) theme = readTheme(); // follows light/dark mode changes
  const seed = st.dinoSnap.view.seed;
  if (!course || course.seed !== seed) course = { seed, list: generateCourse(seed) };
  syncItemButton(st.dinoSnap.view.players[v.you.mark].item);

  const names: Record<Mark, string> = v.you.mark === "X"
    ? { X: v.you.name, O: v.opponent?.name ?? "Opponent" }
    : { O: v.you.name, X: v.opponent?.name ?? "Opponent" };
  drawRace(ctx, st.dinoSnap, v.you.mark, names, course.list, theme, now);
}
requestAnimationFrame(dinoLoop);

// ---------- Ludo panel ----------
function ludoText(v: RoomView): string {
  const e = v.ludo!.lastEvent;
  if (!e) return "Roll a 6 to bring a token out. Land on opponents to send them home. Get all 4 tokens home first!";
  const you = e.mark === v.you.mark;
  const who = you ? "You" : v.opponent?.name ?? "Opponent";
  const head = `${who} rolled a ${e.die}`;
  if (e.noMove) return `${head} — no move possible${e.extraTurn ? ", rolls again" : ""}`;
  if (e.token === null) return you ? `${head} — choose a token to move` : `${head} — choosing a token…`;
  let t = e.from < 0 ? `${head} — token ${e.token + 1} left the yard` : `${head} — moved token ${e.token + 1}`;
  if (e.to === 56) t += " — reached home! 🏁";
  if (e.captured) t += ` — captured ${e.captured} token${e.captured > 1 ? "s" : ""}! 💥`;
  if (e.extraTurn) t += " — roll again";
  return t;
}

function ludoPanel(v: RoomView) {
  const L = v.ludo!;
  const e = L.lastEvent;
  const myTurn = v.status === "playing" && v.turn === v.you.mark && !!v.opponent?.connected;
  const fresh = !!e && st.prevRollKey !== rollKey(v);
  const mine = L.tokens[v.you.mark];
  return h("div", { class: "ludo-panel" },
    h("div", { class: "dice-panel" },
      h("div", { class: `die ${fresh ? "rolling" : ""}`, "aria-hidden": "true" }, e ? DIE_FACES[e.die - 1] : "🎲"),
      h("div", { class: "dice-side" },
        h("p", { class: "roll-text" }, ludoText(v)),
        v.status === "playing" && L.phase === "roll"
          ? h("button", { class: "primary roll-btn", disabled: !myTurn, "data-focus": "roll", onClick: rollDice }, myTurn ? "🎲 Roll dice" : "Waiting for opponent…")
          : null,
      ),
    ),
    // Big, easy-to-tap buttons as an alternative to tapping the small tokens on the board
    v.status === "playing" && L.phase === "move" && myTurn
      ? h("div", { class: "token-picks", role: "group", "aria-label": "Choose a token to move" },
          ...L.legal.map((i) => h("button", { class: "primary", "data-focus": `pick-${i}`, onClick: () => pickToken(i) }, `Token ${i + 1}`, h("small", {}, describeToken(mine[i])))))
      : null,
  );
}

function winLineSvg(line: [number, number, number]) {
  const pt = (i: number) => [((i % 3) + 0.5) * (100 / 3), (Math.floor(i / 3) + 0.5) * (100 / 3)];
  const [x1, y1] = pt(line[0]);
  const [x2, y2] = pt(line[2]);
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("class", "win-line");
  svg.setAttribute("aria-hidden", "true");
  const l = document.createElementNS(ns, "line");
  // extend slightly past the centres of the outer cells
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy), ext = 6;
  l.setAttribute("x1", String(x1 - (dx / len) * ext)); l.setAttribute("y1", String(y1 - (dy / len) * ext));
  l.setAttribute("x2", String(x2 + (dx / len) * ext)); l.setAttribute("y2", String(y2 + (dy / len) * ext));
  svg.append(l);
  return svg;
}

function boardKey(e: KeyboardEvent, i: number) {
  const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 };
  const d = moves[e.key];
  if (d === undefined) return;
  const col = i % 3, row = Math.floor(i / 3);
  if ((e.key === "ArrowLeft" && col === 0) || (e.key === "ArrowRight" && col === 2)) return;
  if ((e.key === "ArrowUp" && row === 0) || (e.key === "ArrowDown" && row === 2)) return;
  e.preventDefault();
  (app.querySelector(`[data-i="${i + d}"]`) as HTMLElement | null)?.focus();
}

function rematchButton(v: RoomView) {
  const label = v.rematch.you ? "Waiting for opponent…" : v.rematch.opponent ? "Rematch (opponent is ready)" : "Rematch";
  return h("button", { class: "primary", disabled: v.rematch.you, onClick: rematch, "data-focus": "rematch" }, label);
}

function resultOverlay(v: RoomView) {
  const won = v.winner === v.you.mark, draw = v.winner === "draw";
  const title = draw ? "It's a draw!" : won ? "You win! 🎉" : "You lose";
  const card = h("div", { class: "card", role: "dialog", "aria-modal": "true", "aria-labelledby": "rt" },
    h("div", { id: "rt", class: `result-title ${draw ? "" : won ? "win" : "lose"}` }, title),
    h("p", { class: "muted" }, `Score — You ${v.score[v.you.mark]} · Draws ${v.score.draws} · Opponent ${v.score[v.you.mark === "X" ? "O" : "X"]}`),
    rematchButton(v),
    h("button", { onClick: () => { st.hideResult = true; render(); } }, "View board"),
    h("button", { class: "danger", onClick: leave }, "Leave"),
  );
  trapFocus(card);
  return h("div", { class: "overlay" }, card);
}

function approvalOverlay(v: RoomView) {
  const p = v.pendingRequest!;
  const card = h("div", { class: "card", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "at" },
    h("h2", { id: "at" }, `${p.name} wants to join`),
    h("p", { class: "muted" }, "Accept to start the game. Expires in ", h("span", { id: "approval-secs" }, `${secondsLeft(p.expiresAt)}s`), "."),
    h("div", { class: "row" },
      h("button", { class: "primary", "data-focus": "accept", onClick: () => decide(true) }, "Accept"),
      h("button", { onClick: () => decide(false) }, "Decline"),
    ),
  );
  trapFocus(card);
  queueMicrotask(() => (card.querySelector("[data-focus=accept]") as HTMLElement | null)?.focus());
  return h("div", { class: "overlay" }, card);
}

/** Keep Tab inside a modal dialog. */
function trapFocus(card: HTMLElement) {
  card.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const f = [...card.querySelectorAll<HTMLElement>("button:not(:disabled)")];
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
}

// Live countdowns: update just the text nodes so focus and animations aren't disturbed.
setInterval(() => {
  const v = st.view;
  if (!v) return;
  const g = document.getElementById("grace");
  if (g && v.opponent?.graceEndsAt) g.textContent = ` (${secondsLeft(v.opponent.graceEndsAt)}s)`;
  const a = document.getElementById("approval-secs");
  if (a && v.pendingRequest) a.textContent = `${secondsLeft(v.pendingRequest.expiresAt)}s`;
}, 500);

render();
