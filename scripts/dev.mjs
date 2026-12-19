// `npm run dev`: API server (auto-restart) + Vite dev server with hot reload.
// Uses `node` directly instead of .bin shims (those break in paths containing '&' on Windows).
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const run = (args) => spawn(process.execPath, args, { cwd: root, stdio: "inherit" });
const procs = [
  run([join(root, "node_modules/tsx/dist/cli.mjs"), "watch", "server/index.ts"]),
  run([join(root, "node_modules/vite/bin/vite.js")]),
];
const stop = () => procs.forEach((p) => p.kill());
procs.forEach((p) => p.on("exit", stop));
process.on("SIGINT", stop);
