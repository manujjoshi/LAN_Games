// @vitest-environment jsdom
// The joiner's home screen must show (and lock to) the game the host chose.
// Loads the real client with a fake socket and drives it like a user would.
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const handlers: Record<string, Array<(...a: any[]) => void>> = {};
  const emitted: Array<[string, ...any[]]> = [];
  const fake: any = {
    on: (ev: string, cb: (...a: any[]) => void) => { (handlers[ev] ??= []).push(cb); return fake; },
    emit: (ev: string, ...a: any[]) => { emitted.push([ev, ...a]); },
    disconnect: () => fake,
    connect: () => fake,
  };
  return { handlers, emitted, fake };
});
vi.mock("socket.io-client", () => ({ io: () => h.fake }));

const $ = (sel: string) => document.querySelector(sel) as HTMLElement | null;
const $$ = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const lastPeek = () => [...h.emitted].reverse().find((e) => e[0] === "room:peek")!;
const tick = () => new Promise((r) => setTimeout(r, 0));
const allLocked = () => $$(".seg").every((b) => (b as HTMLButtonElement).disabled);
const noneLocked = () => $$(".seg").every((b) => !(b as HTMLButtonElement).disabled);

function type(value: string) {
  const input = $("#code") as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("joiner's screen follows the host's game", () => {
  it("opening a join link auto-selects and locks the host's game; editing the code unlocks it", async () => {
    history.replaceState(null, "", "/join/abc234"); // what a QR code / shared link opens
    document.body.innerHTML = `<main id="app"></main><div id="announcer"></div>`;
    await import("./main");

    h.handlers["connect"].forEach((cb) => cb()); // socket connects -> client looks the code up
    const [, payload, ack] = lastPeek();
    expect(payload).toEqual({ code: "ABC234" });
    ack({ ok: true, game: "dino", hostName: "Hana", full: false }); // server: a Dino Race hosted by Hana
    await tick();

    // The host's game is selected (not the default tic-tac-toe) and the picker is locked.
    const selected = $$(".seg.selected");
    expect(selected).toHaveLength(1);
    expect(selected[0].textContent).toContain("Dino Race");
    expect(allLocked()).toBe(true);
    expect($(".picker .picker-label")!.textContent).toContain("Hana");
    expect($(".peek-banner")!.textContent).toContain("Dino Race");
    expect($$("button").some((b) => b.textContent === "Join Dino Race")).toBe(true);

    // Changing the code releases the lock again.
    type("ABC");
    await tick();
    expect(noneLocked()).toBe(true);
    expect($(".peek-banner")).toBeNull();
    expect($$("button").some((b) => b.textContent === "Join")).toBe(true);
  });

  it("typing a full code looks it up and shows that game; a bad code shows an error and no lock", async () => {
    type("LUDO22");
    const [, p1, ack1] = lastPeek();
    expect(p1).toEqual({ code: "LUDO22" });
    ack1({ ok: true, game: "ludo", hostName: "Sam", full: false });
    await tick();
    expect($(".seg.selected")!.textContent).toContain("Ludo");
    expect($$("button").some((b) => b.textContent === "Join Ludo")).toBe(true);

    type("ZZZZZZ");
    const [, , ack2] = lastPeek();
    ack2({ ok: false, error: "ROOM_NOT_FOUND", message: "No game found with that code." });
    await tick();
    expect($(".notice")!.textContent).toContain("No game found");
    expect(noneLocked()).toBe(true);
  });

  it("ignores a late answer for a code that has since been edited", async () => {
    type("SNAKE2");
    const [, , lateAck] = lastPeek();
    type("SNAKE3"); // the user kept typing
    const [, , freshAck] = lastPeek();
    freshAck({ ok: true, game: "snakes", hostName: "Kim", full: false });
    lateAck({ ok: true, game: "tictactoe", hostName: "Old", full: false }); // arrives out of order
    await tick();
    expect($(".seg.selected")!.textContent).toContain("Snakes");
    expect($(".peek-banner")!.textContent).toContain("Kim");
  });

  it("a full room is reported and does not lock the picker", async () => {
    type("FULL22");
    const [, , ack] = lastPeek();
    ack({ ok: true, game: "dino", hostName: "Zed", full: true });
    await tick();
    expect($(".notice")!.textContent).toContain("two players");
    expect(noneLocked()).toBe(true);
  });
});
