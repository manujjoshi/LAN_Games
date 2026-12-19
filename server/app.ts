// Builds the HTTP + Socket.IO server without listening, so tests can reuse it.
import express from "express";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "socket.io";
import { attachHandlers, type IoServer } from "./handlers";

const here = dirname(fileURLToPath(import.meta.url));
export const CLIENT_DIST = join(here, "..", "client", "dist");

export function createApp(baseUrl: () => string) {
  const app = express();
  app.disable("x-powered-by");
  const http = createServer(app);
  const io: IoServer = new Server(http, { serveClient: false });
  const wiring = attachHandlers(io, baseUrl);

  if (existsSync(CLIENT_DIST)) {
    app.use(express.static(CLIENT_DIST));
    // /join/ABC123 and any other deep link -> the single-page app
    app.get("*", (_req, res) => res.sendFile(join(CLIENT_DIST, "index.html")));
  } else {
    app.get("*", (_req, res) =>
      res.status(503).type("text").send("Client not built yet. Run `npm run build` (or use `npm run dev`)."),
    );
  }
  return { app, http, io, ...wiring };
}
