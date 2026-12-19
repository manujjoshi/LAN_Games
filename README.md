# LAN Multiplayer Games

Two players on the same Wi-Fi / local network play **Tic-Tac-Toe**, **Snakes & Ladders** or **Ludo** in real time from their own devices. No internet, accounts or installs: just a browser.

## Requirements

- **Node.js 18 or newer** (developed on Node 24)
- All players on the **same local network**

## Install & run

```bash
npm install
npm start
```

The first `npm start` builds the frontend automatically, then starts one server that serves the app **and** the WebSocket traffic on port 3000, bound to `0.0.0.0`. The terminal prints something like:

```
  LAN Tic-Tac-Toe is running!

  Open http://192.168.1.23:3000 on any device on this Wi-Fi
```

| Command | What it does |
|---|---|
| `npm start` | Build (if needed) and run the server |
| `npm run build` | Rebuild the frontend into `client/dist` |
| `npm run dev` | Dev mode: server auto-restart + Vite hot reload on port 5173 |
| `npm test` | Run all unit, integration and render smoke tests |
| `npm run typecheck` | Type-check server, client and shared code |

Environment variables: `PORT` (default `3000`) and `HOST_IP` (force the IP address used in join links).

## How to play / share the link

1. **Host:** open the printed URL, optionally type your name, pick **Tic-Tac-Toe**, **Snakes & Ladders** or **Ludo**, press **Create Game**. You get a 6-character code, a join link, a QR code and a **Copy link** button.
2. **Guest:** scan the QR / open the link (the code is pre-filled), or open the app and type the code. Press **Join**.
3. **Host** sees "<Name> wants to join" and presses **Accept** or **Decline** (requests expire after 60 s).
4. The host moves first; the first mover alternates on every rematch. After a game, both players must press **Rematch** to play again. The session score is kept until someone leaves.

If you refresh or lose Wi-Fi, you can return to your seat within **30 seconds** (your seat token lives in `sessionStorage`, so use the same browser tab).

### Snakes & Ladders rules

- 10×10 board; both pawns start off the board and take turns rolling one die (the **server** rolls, so nobody can cheat).
- Landing on a ladder's bottom climbs you up; landing on a snake's head slides you down.
- You must land **exactly on 100** to win; a roll that would overshoot means you stay where you are.
- No extra turn for rolling a 6. Host is the orange pawn and rolls first on game 1; the first roller alternates on rematches.
- The board layout lives in `shared/snakes.ts` (easy to edit); rules in `server/snakes.ts`.

### Ludo rules

- 2 players, 4 tokens each (host = orange, guest = blue). Tokens start in the yard; roll a **6** to bring one out. A 6 also gives you another roll.
- Each token goes once around the 52-square ring, then up its own 5-square home column, and needs an **exact roll** to reach home.
- Landing on an opponent's token **captures** it (back to its yard), unless the square is **safe**: the 2 start squares and the 6 ★ squares.
- If only one token can move, the server moves it for you; if there's a choice, tap a pulsing token on the board or one of the "Token N" buttons.
- First player with all 4 tokens home wins. No "three sixes" rule and no extra turn for captures. Geometry is in `shared/ludo.ts`, rules in `server/ludo.ts`.

## Troubleshooting

- **Firewall prompt (Windows / macOS):** the first run asks to allow Node.js on the network. Choose **Allow** (on Windows tick *Private networks*). If you dismissed it, allow `node` through *Windows Defender Firewall → Allowed apps* or *macOS System Settings → Network → Firewall → Options*.
- **Other devices can't connect:**
  - Phone and computer must be on the **same Wi-Fi**. Test with `http://<your-ip>:3000` in the phone browser.
  - **Guest networks and "client isolation" / "AP isolation"** (common on public, hotel, school and guest Wi-Fi) block devices from reaching each other. Use a normal network, or a phone hotspot that the computer also joins.
  - **VPNs** can hijack routing or pick the wrong adapter. Disconnect the VPN, or choose the right address with `HOST_IP=192.168.x.x npm start` (PowerShell: `$env:HOST_IP="192.168.x.x"; npm start`).
- **Wrong IP in the link / QR:** the server ranks real Wi-Fi/Ethernet adapters above virtual ones (Docker, WSL, VirtualBox, VPN). Other detected addresses are listed at startup; override with `HOST_IP`.
- **"Port 3000 is already in use":** `PORT=3001 npm start` (PowerShell: `$env:PORT=3001; npm start`).
- **Copy link doesn't work:** browsers restrict the clipboard on plain `http://`; the app falls back to an older method, and the link is always shown for manual copying.
- **Windows path containing `&`:** all npm scripts call `node` directly because npm's `.bin` shims break in such folders.

## Architecture

```
server/   (ludo.ts: ludo rules)  index.ts (boot + LAN banner), app.ts (Express + Socket.IO), handlers.ts (events, rate limits),
          roomManager.ts (rooms, timers, reconnect), game.ts (tic-tac-toe rules), snakes.ts (snakes & ladders rules), helpers.ts (codes, names, limiter, LAN IP)
client/   plain TypeScript + Vite: main.ts (state + rendering), util.ts, styles.css
shared/   types.ts, events.ts, snakes.ts (board layout) used by both sides
```

- **Why plain TypeScript, not React?** There are five simple screens and one small piece of state, all derived from a single server snapshot. A tiny render function is easier to read and ships ~27 kB gzipped.
- **Server-authoritative:** the server owns board, turn, score and timers and validates every move (room, seat, turn, empty cell, game not over). Clients only send intents and render the `RoomView` snapshot the server pushes.
- **In-memory only:** rooms vanish when empty, after 30 min of inactivity, or when a player doesn't return within 30 s.
- **Safety:** names are stripped of HTML/control chars and capped at 16 chars and are rendered as text only; join/resume attempts are rate-limited per socket (5 / 30 s) and per IP (20 / min); codes are case-insensitive.

## Socket events

Client → Server

| Event | Payload | Ack / notes |
|---|---|---|
| `room:create` | `{ name?, game?: "tictactoe" \| "snakes" }` | `{ ok, code, token, joinUrl, view }` |
| `room:join` | `{ code, name? }` | `{ ok, code }`; request now waits for host. Errors: `ROOM_NOT_FOUND`, `ROOM_FULL`, `ROOM_BUSY`, `RATE_LIMITED` |
| `room:resume` | `{ code, token }` | `{ ok, view, joinUrl }`; re-attaches to your seat |
| `room:leave` | – | Closes the room; opponent gets `opponent:gone` |
| `join:decide` | `{ accept: boolean }` | Host only |
| `game:move` | `{ cell: 0-8 }` | `{ ok }` or error (`NOT_YOUR_TURN`, `CELL_TAKEN`, `OUT_OF_RANGE`, `GAME_OVER`, …) |
| `game:pick` | `{ token: 0-3 }` | Ludo only: choose which token to move after a roll with several options |
| `game:roll` | – | Snakes & Ladders and Ludo; server rolls the die. Errors: `NOT_YOUR_TURN`, `GAME_OVER`, … |
| `game:rematch` | – | Both players must send it; first mover alternates |

Server → Client

| Event | Payload | Notes |
|---|---|---|
| `game:state` | `RoomView` | Full snapshot, pushed on every change (gameType, board, turn, winner, winLine, snakes pawn positions + last roll, ludo tokens / phase / legal moves / last event, score, opponent connection + grace deadline, rematch votes, host-only `pendingRequest`) |
| `join:outcome` | `{ status: "accepted", token, view }` \| `{ status: "declined" }` \| `{ status: "expired" }` | To the joining guest |
| `opponent:gone` | – | Opponent left, didn't return within 30 s, or room expired |

## Ideas not built (out of scope)

Chat/emoji reactions, spectators, 4×4 mode, more games, an extra turn on a 6 (snakes), 3-6s rule and 4-player Ludo, play vs. computer, sound effects, room passwords, packaging as a desktop app.
