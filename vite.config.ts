import { defineConfig } from "vite";

// The client lives in /client; the production build goes to /client/dist,
// which the Express server serves statically.
export default defineConfig({
  root: "client",
  build: { outDir: "dist", emptyOutDir: true },
  server: {
    host: "0.0.0.0",
    port: 5173,
    proxy: {
      "/socket.io": { target: "http://localhost:3000", ws: true },
      "/api": "http://localhost:3000",
    },
  },
});
