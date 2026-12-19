// `npm start`: build the client if needed, then run the server (TypeScript via tsx).
import { existsSync } from "node:fs";
import { spawnSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const run = (args, opts = {}) =>
  spawnSync(process.execPath, args, { cwd: root, stdio: "inherit", ...opts });

if (!existsSync(join(root, "client", "dist", "index.html"))) {
  console.log("Building client (first run)...");
  const r = run([join(root, "node_modules", "vite", "bin", "vite.js"), "build"]);
  if (r.status !== 0) process.exit(r.status ?? 1);
}

const child = spawn(
  process.execPath,
  [join(root, "node_modules", "tsx", "dist", "cli.mjs"), "server/index.ts"],
  { cwd: root, stdio: "inherit" },
);
child.on("exit", (code) => process.exit(code ?? 0));
