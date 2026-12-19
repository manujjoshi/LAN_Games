// Small DOM + browser helpers for the client.
import QRCode from "qrcode";

type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, string | number | boolean | EventListener | undefined | null>;

/** Tiny hyperscript. Strings become text nodes (never HTML) so user names can't inject markup. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === "class") el.className = String(v);
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (typeof c === "number") el.append(String(c)); // keep 0 (a valid score)
    else if (c) el.append(c);
  }
  return el;
}

/** Clipboard API needs a secure context; plain http://192.168.x.x is not one, so fall back. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through */ }
  const ta = h("textarea", { readonly: true, style: "position:fixed;opacity:0;top:0;left:0" });
  ta.value = text;
  document.body.append(ta);
  ta.select();
  ta.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  ta.remove();
  return ok;
}

export const qrDataUrl = (text: string) =>
  QRCode.toDataURL(text, { margin: 1, width: 400, errorCorrectionLevel: "M" });

export function announce(msg: string) {
  const el = document.getElementById("announcer");
  if (el) el.textContent = msg;
}

const SVG_NS = "http://www.w3.org/2000/svg";
/** SVG element builder (children are strings -> text nodes, or nodes). */
export function sv<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
  ...kids: (Node | string)[]
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, val] of Object.entries(attrs)) el.setAttribute(k, String(val));
  for (const kid of kids) el.append(kid);
  return el;
}
