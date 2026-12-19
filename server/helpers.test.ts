import { describe, expect, it } from "vitest";
import {
  CODE_ALPHABET, CODE_LENGTH, RateLimiter, detectLanAddresses, generateCode, normalizeCode, sanitizeName,
} from "./helpers";

describe("room codes", () => {
  it("excludes ambiguous characters", () => {
    for (const ch of "0O1IL") expect(CODE_ALPHABET).not.toContain(ch);
  });
  it("generates 6 valid chars", () => {
    for (let i = 0; i < 200; i++) {
      const c = generateCode();
      expect(c).toHaveLength(CODE_LENGTH);
      expect(normalizeCode(c)).toBe(c);
    }
  });
  it("is case-insensitive and trims", () => {
    expect(normalizeCode("  abc234 ")).toBe("ABC234");
  });
  it.each([null, 123, "ABC", "ABCDEFG", "ABC0EF", "ABC1EF", "ABCOEF"])("rejects %s", (v) => {
    expect(normalizeCode(v)).toBeNull();
  });
});

describe("sanitizeName", () => {
  it("strips HTML", () => {
    expect(sanitizeName("<b>Bob</b>")).toBe("Bob");
    expect(sanitizeName("<img src=x onerror=alert(1)>Al")).toBe("Al");
    expect(sanitizeName("<script")).toBe("Player");
  });
  it("limits length and collapses whitespace", () => {
    expect(sanitizeName("a".repeat(100))).toHaveLength(16);
    expect(sanitizeName("  A   B  ")).toBe("A B");
  });
  it("removes control characters and falls back", () => {
    expect(sanitizeName("A\u0000\u0007B")).toBe("AB");
    expect(sanitizeName("   ")).toBe("Player");
    expect(sanitizeName(42, "Host")).toBe("Host");
  });
});

describe("RateLimiter", () => {
  it("blocks past the limit and recovers after the window", () => {
    let t = 0;
    const rl = new RateLimiter(5, 1000, () => t);
    for (let i = 0; i < 5; i++) expect(rl.allow("a")).toBe(true);
    expect(rl.allow("a")).toBe(false);
    expect(rl.allow("b")).toBe(true); // independent keys
    t = 1001;
    expect(rl.allow("a")).toBe(true);
  });
});

describe("detectLanAddresses", () => {
  const info = (address: string, internal = false) =>
    ({ address, family: "IPv4", internal, netmask: "", mac: "", cidr: null }) as any;
  it("skips internal, IPv6 and ranks physical private adapters first", () => {
    const res = detectLanAddresses({
      lo: [info("127.0.0.1", true)],
      "vEthernet (WSL)": [info("172.20.0.1")],
      "Wi-Fi": [info("192.168.1.23"), { ...info("fe80::1"), family: "IPv6" }],
    });
    expect(res.map((r) => r.address)).toEqual(["192.168.1.23", "172.20.0.1"]);
    expect(res[1].likelyVirtual).toBe(true);
  });
});
