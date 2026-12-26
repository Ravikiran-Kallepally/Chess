// Browser port of review.py / coach.py logic, powered by Stockfish WASM.
// Keep in sync with review.py (classify, explain) so both modes give the same advice.
import { Chess } from "../vendor/chess.js";
import { analyse, MATE } from "./engine.js";
import { winPct } from "./util.js";

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const NAME = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
const mv = (c, uci) => { try { return c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || "q" }); } catch { return null; } };

export function classify(loss, isBest, prevCls, forced) {
  if (forced) return "forced";
  if (isBest || loss <= 1) return "best";
  if (loss < 4) return "excellent";
  if (loss < 8) return "good";
  if (["mistake", "blunder"].includes(prevCls) && loss >= 8) return "miss";
  if (loss < 14) return "inaccuracy";
  if (loss < 22) return "mistake";
  return "blunder";
}
const accuracy = loss => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
function blended(losses) {
  if (!losses.length) return null;
  const a = losses.map(l => Math.max(1, accuracy(l)));
  const mean = a.reduce((s, x) => s + x, 0) / a.length, harm = a.length / a.reduce((s, x) => s + 1 / x, 0);
  return Math.round(((mean + harm) / 2) * 10) / 10;
}

function material(c, color) {
  let s = 0;
  for (const row of c.board()) for (const p of row) if (p && p.color === color) s += VAL[p.type];
  return s;
}
function swing(fen, pv, mover, plies = 5) {
  const c = new Chess(fen);
  const m0 = material(c, mover) - material(c, mover === "w" ? "b" : "w");
  for (const u of pv.slice(0, plies)) if (!mv(c, u)) break;
  return material(c, mover) - material(c, mover === "w" ? "b" : "w") - m0;
}
function sanLine(fen, pv, n) {
  const c = new Chess(fen), out = [];
  for (const u of pv.slice(0, Math.max(1, n))) {
    const num = c.turn() === "w" ? `${c.moveNumber()}.` : (out.length ? "" : `${c.moveNumber()}...`);
    const m = mv(c, u); if (!m) break;
    out.push(num + m.san);
  }
  return out.join(" ");
}
const mateIn = cp => Math.abs(cp) >= MATE - 200 ? MATE - Math.abs(cp) : null;

async function threat(fen) {
  const c = new Chess(fen);
  if (c.inCheck()) return [0, null];
  const parts = fen.split(" ");
  parts[1] = parts[1] === "w" ? "b" : "w"; parts[3] = "-";
  let b;
  try { b = new Chess(parts.join(" ")); } catch { return [0, null]; }
  const [l] = await analyse(b.fen(), { depth: 8 });
  if (!l || !l.pv.length) return [0, null];
  const m = mv(new Chess(b.fen()), l.pv[0]);
  if (!m || !(m.captured || m.san.includes("+"))) return [0, null];
  return [l.cp, m.san];
}

function forkTargets(fen, sq) {
  const c = new Chess(fen), p = c.get(sq);
  if (!p) return [];
  const out = [];
  // squares attacked by the piece: use its legal moves from a position where it's that side's turn
  const parts = fen.split(" "); parts[1] = p.color; parts[3] = "-";
  let d; try { d = new Chess(parts.join(" ")); } catch { return []; }
  for (const m of d.moves({ square: sq, verbose: true })) {
    if (!m.captured) continue;
    const q = c.get(m.to);
    const defended = c.isAttacked(m.to, q.color);
    if (q.type === "k" || VAL[q.type] > VAL[p.type] || !defended) out.push(q);
  }
  // a king in check isn't a legal capture target; count check as a target
  if (c.inCheck() && c.turn() !== p.color) out.push({ type: "k" });
  return out;
}

/** Coach text for a weak move. infos: {cp (mover pov), pv} before and after (after from mover pov). */
export async function explain(fen, uci, before, after) {
  const c = new Chess(fen), mover = c.turn();
  const you = mv(new Chess(fen), uci);
  const youSan = you.san;
  const afterC = new Chess(fen); mv(afterC, uci);
  const afterFen = afterC.fen();
  const best = before.pv[0], bestSan = best ? mv(new Chess(fen), best)?.san : null;
  const reply = after.pv[0];
  const parts = [], themes = [];
  if (after.cp <= -(MATE - 200)) {
    const n = mateIn(after.cp);
    parts.push(`${youSan} allows checkmate in ${n}: ${sanLine(afterFen, after.pv, 2 * n - 1)}.`);
    themes.push("allowed-mate");
  } else if (reply) {
    const lost = swing(afterFen, after.pv, mover);
    const rc = new Chess(afterFen), rm = mv(rc, reply);
    if (rm && rm.captured && lost <= -2) {
      const vname = NAME[rm.captured];
      parts.push(rm.to === you.to ? `Your ${vname} on ${you.to} isn't safe there: ${rm.san} wins it.`
        : `This leaves your ${vname} on ${rm.to} unprotected: ${rm.san} wins it.`);
      themes.push("hung-piece");
    } else if (rm && lost <= -2) {
      const tg = forkTargets(rc.fen(), rm.to);
      if (tg.length >= 2) {
        parts.push(`This allows a fork: ${rm.san} attacks your ${tg.slice(0, 2).map(p => NAME[p.type]).join(" and ")} at the same time.`);
        themes.push("allowed-fork");
      } else {
        parts.push(`This lets your opponent win material with ${rm.san} (${sanLine(afterFen, after.pv, 4)}).`);
        themes.push("lost-material");
      }
    }
  }
  if (best && best !== uci) {
    if (before.cp >= MATE - 200) {
      const n = mateIn(before.cp);
      parts.push(`You had checkmate in ${n}! ${sanLine(fen, before.pv, 2 * n - 1)}.`);
      themes.push("missed-mate");
    } else {
      const gain = swing(fen, before.pv, mover);
      const bm = mv(new Chess(fen), best);
      if (gain >= 2 && bm?.captured) { parts.push(`You could have won a ${NAME[bm.captured]} with ${bestSan}.`); themes.push("missed-capture"); }
      else if (gain >= 2) { parts.push(`${bestSan} would have won material (${sanLine(fen, before.pv, 4)}).`); themes.push("missed-tactic"); }
    }
    if (!themes.length || (themes.length === 1 && themes[0] === "lost-material")) {
      const [tcp, tsan] = await threat(fen);
      if (tsan && tcp - (-before.cp) >= 200) {
        parts.push(`Your opponent was threatening ${tsan}. Before every move, ask: \u201cwhat does my opponent want to do next?\u201d`);
        themes.push("ignored-threat");
      }
    }
    if (!parts.length || (themes.length && !["missed-mate", "missed-capture", "missed-tactic"].includes(themes[themes.length - 1])))
      parts.push(`Better was ${bestSan} (${sanLine(fen, before.pv, 3)}).`);
  }
  if (!themes.length) themes.push("positional");
  return { why: parts.join(" "), themes };
}

async function evalAfter(fen, uci, depth) {
  // returns {cp, pv} from the MOVER's point of view after uci is played
  const c = new Chess(fen); mv(c, uci);
  if (c.isCheckmate()) return { cp: MATE, pv: [], fen: c.fen() };
  if (c.isGameOver()) return { cp: 0, pv: [], fen: c.fen() };
  const [l] = await analyse(c.fen(), { depth });
  return { cp: -(l?.cp ?? 0), pv: l?.pv || [], fen: c.fen() };
}

/** Same response as POST /api/explain */
export async function explainMove(fen, uci, depth = 12) {
  const c = new Chess(fen);
  const [b] = await analyse(fen, { depth });
  const a = await evalAfter(fen, uci, depth);
  const before = { cp: b.cp, pv: b.pv }, after = { cp: a.cp, pv: a.pv };
  const loss = Math.max(0, winPct(before.cp) - winPct(after.cp));
  const cls = classify(loss, b.pv[0] === uci, null, c.moves().length === 1);
  let why = "", themes = [];
  if (["inaccuracy", "mistake", "blunder", "miss"].includes(cls)) ({ why, themes } = await explain(fen, uci, before, after));
  const bestSan = b.pv[0] ? mv(new Chess(fen), b.pv[0])?.san : null;
  const whiteEval = c.turn() === "w" ? after.cp : -after.cp;
  return { cls, loss: Math.round(loss * 10) / 10, why, themes, best: bestSan, bestUci: b.pv[0], eval: whiteEval };
}

/** Same response as POST /api/analyse (cp from White's view). */
export async function analyseLines(fen, depth = 12, multipv = 3) {
  const c = new Chess(fen);
  if (c.isGameOver()) return { lines: [], over: true };
  const lines = await analyse(fen, { depth, multipv });
  return {
    lines: lines.map(l => {
      const cc = new Chess(fen), san = [];
      for (const u of l.pv.slice(0, 8)) { const m = mv(cc, u); if (!m) break; san.push(m.san); }
      return { uci: l.pv.slice(0, 8), san, cp: c.turn() === "w" ? l.cp : -l.cp };
    }),
  };
}

/* ---------------- Magnus opening book ---------------- */
let BOOK = null;
export async function loadBook(url) { if (!BOOK) BOOK = await (await fetch(url)).json(); return BOOK; }
export function bookLookup(fen) {
  if (!BOOK) return [];
  const e = BOOK[fen.split(" ").slice(0, 4).join(" ")];
  if (!e) return [];
  const total = Object.values(e).reduce((s, v) => s + v[0], 0);
  const c = new Chess(fen);
  return Object.entries(e).sort((a, b) => b[1][0] - a[1][0]).map(([uci, [n, sc]]) => {
    const m = mv(new Chess(fen), uci);
    return m && { uci, san: m.san, games: n, pct: Math.round(100 * n / total), score: Math.round(100 * sc / n) };
  }).filter(Boolean);
}

/* ---------------- bot ---------------- */
export const BOT = { 1: [1, .40, 400], 2: [2, .28, 300], 3: [3, .18, 220], 4: [4, .12, 160], 5: [6, .07, 110], 6: [8, .04, 70], 7: [10, .02, 40], 8: [14, 0, 15] };
export const BOT_ELO = { 1: 250, 2: 400, 3: 550, 4: 700, 5: 900, 6: 1100, 7: 1400, 8: 1900 };
export async function botMove(fen, level, useBook = true) {
  const c = new Chess(fen);
  if (c.isGameOver()) return { uci: null };
  const ply = (c.moveNumber() - 1) * 2 + (c.turn() === "b" ? 1 : 0);
  if (useBook && ply < 24) {
    const opts = bookLookup(fen);
    if (opts.length) {
      let r = Math.random() * opts.reduce((s, o) => s + o.games, 0);
      for (const o of opts) { r -= o.games; if (r <= 0) return { uci: o.uci, san: o.san, book: true }; }
    }
  }
  const [depth, rnd, temp] = BOT[Math.max(1, Math.min(8, level))];
  const legal = c.moves({ verbose: true });
  if (Math.random() < rnd) { const m = legal[Math.floor(Math.random() * legal.length)]; return { uci: m.from + m.to + (m.promotion || ""), san: m.san }; }
  const lines = await analyse(fen, { depth, multipv: Math.min(6, legal.length) });
  const top = Math.max(...lines.map(l => l.cp));
  const w = lines.map(l => Math.exp((l.cp - top) / temp));
  let r = Math.random() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < lines.length; i++) { r -= w[i]; if (r <= 0) { const u = lines[i].pv[0]; return { uci: u, san: mv(new Chess(fen), u)?.san }; } }
  const u = lines[0].pv[0];
  return { uci: u, san: mv(new Chess(fen), u)?.san };
}

/* ---------------- full game review in the browser ---------------- */
export async function reviewPgn(pgn, color, user, onProgress, depth = 11) {
  const g = new Chess(); g.loadPgn(pgn);
  const hist = g.history({ verbose: true });
  const c = new Chess();
  const fens = [c.fen()];
  for (const h of hist) { c.move(h.san); fens.push(c.fen()); }
  const infos = [];
  for (let i = 0; i < fens.length; i++) {
    const cc = new Chess(fens[i]);
    if (cc.isCheckmate()) infos.push({ cp: -MATE, pv: [] });
    else if (cc.isGameOver()) infos.push({ cp: 0, pv: [] });
    else { const [l] = await analyse(fens[i], { depth }); infos.push({ cp: l?.cp ?? 0, pv: l?.pv || [] }); }
    onProgress && onProgress(i + 1, fens.length);
  }
  const moves = [];
  let prev = null;
  for (let i = 0; i < hist.length; i++) {
    const h = hist[i], mover = h.color, uci = h.from + h.to + (h.promotion || "");
    const eb = infos[i].cp, ea = -infos[i + 1].cp; // mover pov
    const loss = Math.max(0, winPct(eb) - winPct(ea));
    const best = infos[i].pv[0];
    const cls = classify(loss, best === uci, prev, new Chess(fens[i]).moves().length === 1);
    const rec = {
      ply: i, san: h.san, uci, color: mover, eval: mover === "w" ? ea : -ea, cls, loss: Math.round(loss * 10) / 10,
      best: best ? mv(new Chess(fens[i]), best)?.san : null, bestUci: best || null, clock: null, spent: null,
    };
    if (["inaccuracy", "mistake", "miss", "blunder"].includes(cls)) {
      const r = await explain(fens[i], uci, infos[i], { cp: ea, pv: infos[i + 1].pv });
      rec.why = r.why; rec.themes = r.themes;
    }
    moves.push(rec); prev = cls;
  }
  const side = col => {
    const ms = moves.filter(m => m.color === col);
    const counts = {}; for (const k of ["best", "excellent", "good", "inaccuracy", "mistake", "miss", "blunder", "forced"]) counts[k] = ms.filter(m => m.cls === k).length;
    return { accuracy: blended(ms.map(m => m.loss)), counts, moves: ms.length };
  };
  const res = g.header().Result || "*";
  const mine = res === "1/2-1/2" ? "agreed" : (res === "1-0") === (color === "w") ? "win" : "checkmated";
  return {
    uuid: "local-" + Date.now(), url: null, end_time: Date.now() / 1000, date: new Date().toISOString().slice(0, 10),
    time_class: "practice", time_control: "-", color, result: mine, opp_result: mine === "win" ? "checkmated" : "win",
    me: user, opp: "Bot", opening: "", termination: "", white: color === "w" ? user : "Bot", black: color === "b" ? user : "Bot",
    stats: { w: side("w"), b: side("b") }, moves, puzzles: [],
  };
}
