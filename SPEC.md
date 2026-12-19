# Project: LAN Multiplayer Tic-Tac-Toe

Build a real-time, two-player Tic-Tac-Toe web game that people on the same Wi-Fi / local network can play against each other from their own devices (phones, tablets, laptops). No internet connection, accounts, or app installs should be required — players just use a browser.

## Core user flow
1. **Host a game:** Player 1 opens the app and clicks "Create Game". The app generates:
   - a short, easy-to-type room code (6 characters, uppercase letters + digits, avoiding ambiguous characters like 0/O and 1/I/L), and
   - a shareable join link using the host machine's LAN IP, e.g. `http://192.168.1.23:3000/join/ABC123`, plus a QR code of that link.
   Show a "Copy link" button and a waiting screen ("Waiting for opponent…").
2. **Join a game:** Player 2 either opens the link/scans the QR (code pre-filled) or opens the app and types the code, plus an optional display name, and clicks "Join".
3. **Approval:** The host sees a prompt: "<Name> wants to join — Accept / Decline". Only after the host accepts does the game start. A declined player sees a polite message. Join requests expire after 60 seconds.
4. **Play:** Host is X and moves first (make the first-mover alternate on rematches). Moves appear on both screens instantly. Show whose turn it is, highlight the winning line, and announce Win / Lose / Draw.
5. **After the game:** Offer "Rematch" (both players must click it) and "Leave". Keep a running score for the session (X wins, O wins, draws).

## Technical requirements
- **Stack:** Node.js + TypeScript backend using Express and Socket.IO (WebSockets). Frontend in plain HTML/CSS/TypeScript built with Vite (or React + Vite if you think it's cleaner — explain your choice briefly).
- **Single command to run:** `npm install` then `npm start` should start one server that serves the frontend AND handles WebSocket traffic, bound to `0.0.0.0` so other devices on the LAN can reach it.
- **LAN IP detection:** On startup, detect the machine's local IPv4 address(es) (via `os.networkInterfaces()`, skipping internal/virtual adapters where possible) and print clear instructions in the terminal, e.g. `Open http://192.168.1.23:3000 on any device on this Wi-Fi`. Use this IP when building join links.
- **Server-authoritative game logic:** The server holds the board state and validates every move (correct room, correct player, correct turn, empty cell, game not over). Clients only send intents and render state from the server — never trust the client.
- **Rooms:** In-memory room store (no database). Max 2 players per room; extra join attempts get "Room is full". Rooms are deleted when empty or after 30 minutes of inactivity.
- **Disconnects & reconnection:** If a player refreshes or briefly loses Wi-Fi, they should be able to rejoin the same room and seat within 30 seconds (use a player token stored in sessionStorage). The opponent sees "Opponent disconnected — waiting…". If they don't return in time, the remaining player is told and can return to the home screen.
- **Input validation & safety:** Sanitize display names (length limit, strip HTML), rate-limit join attempts per socket to prevent code brute-forcing, and make codes case-insensitive.

## UI / UX
- Clean, responsive, mobile-first design; the board must be easy to tap on a phone.
- Screens: Home (Create / Join), Waiting room (code, link, QR, copy button), Approval prompt (host), Game board, Result overlay.
- Clear status bar: "Your turn (X)", "Opponent's turn", connection status indicator.
- Small touches: hover/tap feedback, a subtle animation when a mark is placed, a winning-line highlight. Support light and dark mode.
- Accessible: buttons and cells are keyboard-navigable with proper ARIA labels.

## Project structure (suggested)
/server  – Express + Socket.IO server, room manager, game logic
/client  – frontend source
/shared  – shared TypeScript types and socket event names
Keep game rules (win/draw detection) in a pure, framework-free module so it can be unit tested.

## Testing
- Unit tests (Vitest or Jest) for the game logic: all 8 win lines, draws, invalid moves, turn order.
- Tests for the room manager: create, join, approve, decline, full room, expiry, reconnection.
- Before finishing, run the tests and start the server to confirm it boots and prints the LAN URL.

## Deliverables
1. Working code following the structure above.
2. A README.md with: requirements (Node version), install & run steps, how to find/share the link, troubleshooting (firewall prompts on Windows/macOS, devices on guest networks or with "client isolation" enabled can't see each other, VPNs interfering).
3. A short summary of the socket events (name, direction, payload).

## Working style
- First, propose a brief plan (architecture, event list, file layout) and then implement it step by step.
- Keep the code readable and commented where the logic isn't obvious.
- Don't add features beyond this spec without asking; list nice-to-have ideas at the end instead (e.g., chat/emojis, spectators, 4x4 mode, play vs. computer, packaging as a desktop app).