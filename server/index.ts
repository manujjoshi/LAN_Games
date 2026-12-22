import { detectLanAddresses } from "./helpers";
import { createApp } from "./app";

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0"; // reachable from other devices on the LAN

// HOST_IP lets you override detection (e.g. when the wrong adapter is picked).
// Detected fresh on every call: DHCP can hand out a new address while the server runs,
// and join links / QR codes must always point at the current one.
const bestAddress = () => process.env.HOST_IP || detectLanAddresses()[0]?.address || "localhost";
const baseUrl = () => `http://${bestAddress()}:${PORT}`;
const addresses = detectLanAddresses();
const best = bestAddress();

const { http } = createApp(baseUrl);

http.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") console.error(`\nPort ${PORT} is already in use. Try: PORT=3001 npm start\n`);
  else console.error(err);
  process.exit(1);
});

http.listen(PORT, HOST, () => {
  console.log("\n  LAN Tic-Tac-Toe is running!\n");
  if (addresses.length === 0 && !process.env.HOST_IP) {
    console.log("  No network connection detected. Connect to Wi-Fi/LAN, then restart.");
    console.log(`  (This computer only: http://localhost:${PORT})\n`);
    return;
  }
  console.log(`  Open ${baseUrl()} on any device on this Wi-Fi\n`);
  const others = addresses.filter((a) => a.address !== best);
  if (others.length) {
    console.log("  Other addresses (if the one above doesn't work):");
    for (const a of others) console.log(`    http://${a.address}:${PORT}   (${a.name}${a.likelyVirtual ? ", probably virtual" : ""})`);
    console.log("  Override with: HOST_IP=<address> npm start\n");
  }
});

const shutdown = () => http.close(() => process.exit(0));
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
