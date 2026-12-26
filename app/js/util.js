let staticApi = null;
export async function api(path, body) {
  if (window.STATIC_MODE) {
    staticApi ??= (await import("./static.js")).staticApi;
    return staticApi(path, body);
  }
  const r = await fetch(path, body === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export function toast(msg, ms = 2600) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(t._h); t._h = setTimeout(() => t.hidden = true, ms);
}

export function winPct(cp) {
  cp = Math.max(-1500, Math.min(1500, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export const CLS_LABEL = {
  best: "Best", excellent: "Excellent", good: "Good", forced: "Forced", inaccuracy: "Inaccuracy",
  mistake: "Mistake", miss: "Miss", blunder: "Blunder",
};
export const CLS_MARK = { best: "\u2605", excellent: "!", good: "", forced: "", inaccuracy: "?!", mistake: "?", miss: "\u2715", blunder: "??" };
export const clsBadge = c => `<span class="cls cls-${c}">${CLS_MARK[c] ? CLS_MARK[c] + " " : ""}${CLS_LABEL[c] || c}</span>`;

export function evalText(cp) {
  if (cp >= 9800) return "M" + Math.max(1, 10000 - cp);
  if (cp <= -9800) return "-M" + Math.max(1, 10000 + cp);
  return (cp > 0 ? "+" : "") + (cp / 100).toFixed(1);
}

export function resultPill(result) {
  if (result === "win") return `<span class="pill win">Won</span>`;
  if (["agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient"].includes(result))
    return `<span class="pill draw">Draw</span>`;
  return `<span class="pill loss">Lost</span>`;
}

export const PIECE = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };

export const THEME_HINT = {
  "hung-piece": "Is one of your pieces attacked or unprotected? Keep everything safe.",
  "lost-material": "Before moving, check what your opponent can capture next.",
  "allowed-fork": "Watch for forks: can a knight or pawn attack two of your pieces at once?",
  "missed-capture": "Something is free. Look at every capture.",
  "missed-tactic": "There's a way to win material. Checks, captures, threats!",
  "missed-mate": "There's a checkmate! Look at every check.",
  "allowed-mate": "Your king is in danger. What is your opponent threatening?",
  "ignored-threat": "What does your opponent want to do next? Stop it.",
  "win-material": "Look for a move that wins material.",
  "capture": "A capture is the key here.",
  "recapture": "Something was just taken. Can you take back?",
  "defend": "Your opponent has a threat. Deal with it first!",
  "mate": "Checkmate is possible. Checks first!",
  "check": "A check is the key move.",
  "positional": "No tactics here: improve your worst piece or take the center.",
};
export function hintFor(tags = []) {
  for (const t of ["missed-mate", "mate", "allowed-mate", "recapture", "missed-capture", "win-material", "defend",
    "ignored-threat", "hung-piece", "allowed-fork", "lost-material", "missed-tactic", "check", "capture"]) {
    if (tags.includes(t)) return THEME_HINT[t];
  }
  return "Checks, captures, threats: look at them in that order.";
}

export function timeAgo(ts) {
  if (!ts) return "";
  const s = Date.now() / 1000 - ts;
  if (s < 3600) return Math.max(1, Math.round(s / 60)) + " min ago";
  if (s < 86400) return Math.round(s / 3600) + " h ago";
  return Math.round(s / 86400) + " d ago";
}
