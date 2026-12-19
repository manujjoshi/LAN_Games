// Small helpers: room codes, tokens, name sanitising, rate limiting, LAN detection.
import { randomInt, randomUUID } from "node:crypto";
import os from "node:os";

/** No 0/O, 1/I/L — avoids look-alikes when typing a code. */
export const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 6;

export function generateCode(): string {
  let s = "";
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}

export const generateToken = () => randomUUID();

/** Uppercase/trim; returns null if the shape is not a valid code. */
export function normalizeCode(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const c = input.trim().toUpperCase();
  if (c.length !== CODE_LENGTH) return null;
  for (const ch of c) if (!CODE_ALPHABET.includes(ch)) return null;
  return c;
}

export const MAX_NAME_LENGTH = 16;

/** Strips tags, control chars and angle brackets; limits length; falls back to a default. */
export function sanitizeName(input: unknown, fallback = "Player"): string {
  if (typeof input !== "string") return fallback;
  const cleaned = input
    .replace(/<[^>]*>?/g, "")              // HTML tags (including unterminated ones)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>&"'`]/g, "") // control chars + HTML-special chars
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME_LENGTH)
    .trim();
  return cleaned || fallback;
}

/** Sliding-window limiter: at most `max` hits per `windowMs` per key. */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private max: number, private windowMs: number, private now: () => number = Date.now) {}

  /** Records a hit; returns false if the key is over the limit. */
  allow(key: string): boolean {
    const t = this.now();
    const recent = (this.hits.get(key) ?? []).filter((h) => t - h < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(t);
    this.hits.set(key, recent);
    return true;
  }

  forget(key: string) {
    this.hits.delete(key);
  }

  /** Drop stale keys so the map cannot grow forever. */
  prune() {
    const t = this.now();
    for (const [k, v] of this.hits) {
      if (v.every((h) => t - h >= this.windowMs)) this.hits.delete(k);
    }
  }
}

const VIRTUAL_NAME = /vethernet|virtualbox|vmware|vbox|docker|veth|^br-|utun|tailscale|zerotier|wsl|hyper-v|loopback|vpn|tap/i;

export interface LanAddress {
  name: string;
  address: string;
  likelyVirtual: boolean;
}

function isPrivate(ip: string): number {
  if (ip.startsWith("192.168.")) return 0;
  if (ip.startsWith("10.")) return 1;
  const m = /^172\.(\d+)\./.exec(ip);
  if (m && +m[1] >= 16 && +m[1] <= 31) return 2;
  if (ip.startsWith("169.254.")) return 9; // link-local, rarely useful
  return 5;
}

/** Non-internal IPv4 addresses, best candidate first. */
export function detectLanAddresses(
  interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces(),
): LanAddress[] {
  const out: LanAddress[] = [];
  for (const [name, infos] of Object.entries(interfaces)) {
    for (const i of infos ?? []) {
      if (i.family !== "IPv4" || i.internal) continue;
      out.push({ name, address: i.address, likelyVirtual: VIRTUAL_NAME.test(name) });
    }
  }
  return out.sort(
    (a, b) =>
      Number(a.likelyVirtual) - Number(b.likelyVirtual) || isPrivate(a.address) - isPrivate(b.address),
  );
}
