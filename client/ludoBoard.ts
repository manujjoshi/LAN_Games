// Draws the Ludo board (15x15 cross layout) and the tokens as one SVG.
import type { Mark, RoomView } from "../shared/types";
import { HOME_COLUMN, RING, SAFE_ABS, START_ABS, tokenXY } from "../shared/ludo";
import { h, sv } from "./util";

const cls = (m: Mark) => (m === "X" ? "x" : "o");

/**
 * @param prev   token positions at the previous render, so tokens glide from there (null = no animation)
 * @param onPick called when the local player taps a movable token (null when it's not their choice)
 */
export function ludoBoard(v: RoomView, prev: Record<Mark, number[]> | null, onPick: ((token: number) => void) | null) {
  const L = v.ludo!;
  const svg = sv("svg", {
    viewBox: "0 0 15 15", class: "ludo-board", role: "group",
    "aria-label": `Ludo board. Your tokens: ${L.tokens[v.you.mark].map((r, i) => `token ${i + 1} ${describe(r)}`).join(", ")}.`,
  });

  // Yards (X top-left, O bottom-right; the other two corners are unused with 2 players)
  const yard = (x: number, y: number, c: string) => {
    svg.append(sv("rect", { x, y, width: 6, height: 6, class: `yard ${c}` }), sv("rect", { x: x + 0.9, y: y + 0.9, width: 4.2, height: 4.2, rx: 0.6, class: "yard-in" }));
  };
  yard(0, 0, "x"); yard(9, 9, "o"); yard(9, 0, "off"); yard(0, 9, "off");
  for (const m of ["X", "O"] as Mark[]) for (const t of [0, 1, 2, 3]) {
    const [cx, cy] = tokenXY(m, -1, t);
    svg.append(sv("circle", { cx, cy, r: 0.62, class: "slot" }));
  }

  // Ring squares; start squares tinted, safe squares starred
  RING.forEach(([c, r], i) => {
    const owner = i === START_ABS.X ? "x" : i === START_ABS.O ? "o" : "";
    svg.append(sv("rect", { x: c, y: r, width: 1, height: 1, class: `lc ${owner}` }));
    if (SAFE_ABS.has(i) && !owner) svg.append(sv("text", { x: c + 0.5, y: r + 0.55, class: "star" }, "★"));
  });
  // Home columns (X and O are used; top/bottom are decoration)
  for (const m of ["X", "O"] as Mark[]) for (const [c, r] of HOME_COLUMN[m]) svg.append(sv("rect", { x: c, y: r, width: 1, height: 1, class: `lc hc ${cls(m)}` }));
  for (let k = 1; k <= 5; k++) svg.append(sv("rect", { x: 7, y: k, width: 1, height: 1, class: "lc hc off" }), sv("rect", { x: 7, y: 14 - k, width: 1, height: 1, class: "lc hc off" }));
  // Centre
  svg.append(
    sv("polygon", { points: "6,6 6,9 7.5,7.5", class: "tri x" }),
    sv("polygon", { points: "9,6 9,9 7.5,7.5", class: "tri o" }),
    sv("polygon", { points: "6,6 9,6 7.5,7.5", class: "tri off" }),
    sv("polygon", { points: "6,9 9,9 7.5,7.5", class: "tri off" }),
  );

  // Tokens. Tokens sharing a square are fanned out so each stays visible.
  const spots: Array<{ m: Mark; i: number; rel: number; x: number; y: number }> = [];
  (["X", "O"] as Mark[]).forEach((m) => L.tokens[m].forEach((rel, i) => {
    const [x, y] = tokenXY(m, rel, i);
    spots.push({ m, i, rel, x, y });
  }));
  const groups = new Map<string, typeof spots>();
  for (const s of spots) {
    const k = `${s.x},${s.y}`;
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  const place = (s: (typeof spots)[number], list: typeof spots) => {
    const n = list.length, k = list.indexOf(s);
    return `translate(${s.x + (k - (n - 1) / 2) * 0.28}px, ${s.y}px)`;
  };

  const mine = v.turn === v.you.mark && L.phase === "move" && onPick;
  for (const s of spots) {
    const list = groups.get(`${s.x},${s.y}`)!;
    const movable = !!mine && s.m === v.you.mark && L.legal.includes(s.i);
    const g = sv("g", { class: `ltoken ${cls(s.m)} ${movable ? "movable" : ""}` });
    if (movable) {
      g.setAttribute("role", "button");
      g.setAttribute("tabindex", "0");
      g.setAttribute("aria-label", `Move token ${s.i + 1} (${describe(s.rel)})`);
      g.addEventListener("click", () => onPick!(s.i));
      g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick!(s.i); } });
    }
    g.append(
      sv("circle", { r: 0.8, class: "hit" }), // generous tap target
      sv("circle", { r: 0.4, class: "body" }),
      sv("text", { y: 0.02, class: "ltext" }, String(s.i + 1)),
    );
    const from = prev?.[s.m][s.i];
    if (from !== undefined && from !== s.rel) {
      const [fx, fy] = tokenXY(s.m, from, s.i);
      g.style.transform = `translate(${fx}px, ${fy}px)`;
      requestAnimationFrame(() => requestAnimationFrame(() => { g.style.transform = place(s, list); }));
    } else {
      g.style.transform = place(s, list);
    }
    svg.append(g);
  }
  return h("div", { class: "ludo-wrap" }, svg);
}

export function describe(rel: number): string {
  if (rel < 0) return "in yard";
  if (rel >= 56) return "home";
  return `step ${rel}`;
}
