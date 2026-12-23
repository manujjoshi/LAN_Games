# LAN Multiplayer Games

Two players on the same Wi-Fi / local network play **Tic-Tac-Toe**, **Snakes & Ladders**, **Ludo** or the real-time **Dino Race** in real time from their own devices. No internet, accounts or installs: just a browser.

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

1. **Host:** open the printed URL, optionally type your name, pick a game (**Tic-Tac-Toe**, **Snakes & Ladders**, **Ludo** or **Dino Race**), press **Create Game**. You get a 6-character code, a join link, a QR code and a **Copy link** button.
2. **Guest:** scan the QR / open the link (the code is pre-filled), or open the app and type the code. As soon as the code is complete the screen **automatically shows and locks the host's game** ("Join Dino Race — hosted by Hana"), so there is nothing to pick. Press **Join**.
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

### Dino Race rules

Both players run side by side on one screen (you on top) over the **same obstacle course** (same random seed), so it's fair. First to the finish line wins; a progress bar at the top shows both runners. It starts with a 3-2-1 countdown, and a clean race takes about 40 seconds.

**Controls:** Jump = Space / ↑ / W / tap the track / JUMP button · Duck = hold ↓ / S / DUCK button · Use item = E / F / Shift / Enter / ITEM button.

**Hurdles** (they get nastier the further you go; each type appears regularly rather than clumping):

| Hurdle | What to do |
|---|---|
| Cactus (single, double, triple) and tall cactus walls | Jump (walls need a proper jump) |
| Pit (a gap in the ground, 70-105 wide) | Jump across it (you only fall when clearly over the gap) |
| Overhead beam | Duck under it (a jump hits it) |
| Birds | Low: jump · mid-height: duck · high: run under |
| Mud patch | Slows you to half speed unless you jump over it |

**Crashing is a stumble, not game over:** you freeze for ~0.6 s, your speed resets (and any turbo is lost), and you flash invulnerable for a moment. Clean running makes you steadily faster.

**What decides the race — items.** Floating **? boxes** give you **one** item. Ground boxes you simply run through; about half are up high, so **jump near them to grab** (the grab area is generous, anywhere close counts). A "+ ⚡ TURBO!" pop-up confirms the pickup. While you're holding an item, boxes are greyed out and you can't take more: press **E** to use it first. Both players see the same boxes, so it comes down to who grabs, times and dodges better:

- ⚡ **Turbo**: a big speed burst for ~2.4 s.
- 💣 **Sabotage**: drops two cacti in your **opponent's** lane, ahead of them (red, with a ⚠ sign). It is always placed in a clear stretch, so it is beatable.

You can see which item the other player is holding. If someone disconnects mid-race, the race pauses until they return (30 s grace as usual).

**Big screen:** the track is wide and sized to fit your screen height. Press **⛶ Fullscreen**, or turn your phone sideways: the controls then float over the track corners.

**Under the hood:** the server simulates the race at ~30 ticks/s and streams snapshots; clients draw at 60 fps with smoothing. Inputs are only "jump pressed", "duck held" and "use item". A bot test checks that **every generated course can be finished without a crash** (seeds 1-40). Constants and course generation: `shared/dino.ts`; physics and items: `server/dino.ts`; drawing: `client/dinoRender.ts`.

### Tank Duel rules

An original turn-based artillery game for two (inspired by the classic "artillery" genre, not a copy of any particular title).

- Each player gets the **same ten weapons** (3 light, 4 medium, 3 heavy, dealt randomly per match) and may fire each **once**. Ten shots each, then the higher score wins.
- On your turn: set the **angle** and **power**, optionally **drive** a little (limited fuel), pick a weapon and **fire**. Keys: `←` `→` angle, `↑` `↓` power (hold Shift for bigger steps), `A` / `D` drive, `[` `]` change weapon, `Space` fire. On a phone use the sliders and buttons.
- Points are scored by blast damage: the closer to the enemy tank, the more points. **Points go to the player who was NOT hit**, so a shot that lands on your own tank gifts your rival points.
- Terrain is destructible: craters swallow ground, dirt weapons build it up, and tanks drop when the ground under them disappears.
- Weapons: rockets and nukes, fans (double / triple shots), bursts that split at the top of their arc, rollers, bouncers, burrowers and a bunker buster, plus dirt weapons.

**Under the hood:** the server simulates the whole shot (120 Hz physics) and sends a recording of every projectile path and blast; both clients replay it, applying the same crater code (`shared/tanks.ts`) so the terrain matches exactly. Rules: `server/tanks.ts`; drawing and replay: `client/tanksRender.ts`.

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
server/   (ludo.ts, dino.ts: game rules)  index.ts (boot + LAN banner), app.ts (Express + Socket.IO), handlers.ts (events, rate limits),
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
| `room:join` | `{ code, name? }` | `{ ok, code, game }`; request now waits for host. Errors: `ROOM_NOT_FOUND`, `ROOM_FULL`, `ROOM_BUSY`, `RATE_LIMITED` |
| `room:peek` | `{ code }` | `{ ok, game, hostName, full }`: which game a code is for, so the joiner's screen can show/lock it. Rate-limited. |
| `room:resume` | `{ code, token }` | `{ ok, view, joinUrl }`; re-attaches to your seat |
| `room:leave` | – | Closes the room; opponent gets `opponent:gone` |
| `join:decide` | `{ accept: boolean }` | Host only |
| `game:move` | `{ cell: 0-8 }` | `{ ok }` or error (`NOT_YOUR_TURN`, `CELL_TAKEN`, `OUT_OF_RANGE`, `GAME_OVER`, …) |
| `game:pick` | `{ token: 0-3 }` | Ludo only: choose which token to move after a roll with several options |
| `game:roll` | – | Snakes & Ladders and Ludo; server rolls the die. Errors: `NOT_YOUR_TURN`, `GAME_OVER`, … |
| `dino:jump` | – | Dino Race: jump pressed |
| `dino:duck` | `{ down: boolean }` | Dino Race: duck held / released |
| `dino:item` | – | Dino Race: use the held item (turbo / sabotage) |
| `tank:fire` | `{ weapon, angle, power }` + ack | Tank Duel: fire an unused weapon (server simulates the shot) |
| `tank:move` | `{ dir: -1 \| 1 }` | Tank Duel: drive one step (uses fuel) |
| `tank:aim` | `{ angle, power }` | Tank Duel: show my aim to the opponent |
| `game:rematch` | – | Both players must send it; first mover alternates |

Server → Client

| Event | Payload | Notes |
|---|---|---|
| `game:state` | `RoomView` | Full snapshot, pushed on every change (gameType, board, turn, winner, winLine, snakes pawn positions + last roll, ludo tokens / phase / legal moves / last event, dino snapshot, score, opponent connection + grace deadline, rematch votes, host-only `pendingRequest`) |
| `join:outcome` | `{ status: "accepted", token, view }` \| `{ status: "declined" }` \| `{ status: "expired" }` | To the joining guest |
| `tank:live` | `TankLive` | Tank Duel: tank positions, aim and fuel while someone lines up a shot |
| `dino:tick` | `DinoView` | Dino Race: real-time snapshot ~30/s (positions, speed, stun, held item, turbo, dropped hazards, taken boxes); the course is rebuilt from `seed` on each client |
| `opponent:gone` | – | Opponent left, didn't return within 30 s, or room expired |

## Ideas not built (out of scope)

Chat/emoji reactions, spectators, 4×4 mode, more games, power-ups for the dino race, an extra turn on a 6 (snakes), 3-6s rule and 4-player Ludo, play vs. computer, sound effects, room passwords, packaging as a desktop app.
