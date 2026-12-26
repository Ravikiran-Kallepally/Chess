// Beginner-friendly move display: "♞ Knight b5 → d6" with a piece picture,
// and hover-to-highlight for moves/squares mentioned in coach text.
import { Chess, pieceUrl } from "./board.js";

const NAME = { p: "Pawn", n: "Knight", b: "Bishop", r: "Rook", q: "Queen", k: "King" };

export function moveInfo(fen, uci) {
  const c = new Chess(fen);
  let m = null;
  try { m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || "q" }); } catch { }
  return m;
}

/** HTML label for a move played from `fen`. */
export function moveLabel(fen, uci) {
  const m = moveInfo(fen, uci);
  if (!m) return `<b>${uci}</b>`;
  let text;
  if (m.san.startsWith("O-O")) text = `<b>Castles</b> ${m.san === "O-O" ? "kingside" : "queenside"}`;
  else {
    text = `<b>${NAME[m.piece]}</b> ${m.from} \u2192 ${m.to}`;
    if (m.captured) text += `, takes ${NAME[m.captured].toLowerCase()}`;
    if (m.promotion) text += `, becomes a ${NAME[m.promotion].toLowerCase()}`;
  }
  if (m.san.endsWith("#")) text += ", <b>checkmate!</b>";
  else if (m.san.endsWith("+")) text += ", check";
  return `<span class="mvl" data-from="${m.from}" data-to="${m.to}" title="Written as ${m.san}">` +
    `<i class="pi" style="background-image:url(${pieceUrl(m.color, m.piece)})"></i>${text}</span>`;
}

/** "Nd6" -> [knight icon]d6 (pawn moves get a pawn icon too) for move lists. */
export function figurine(san, color) {
  const t = { K: "k", Q: "q", R: "r", B: "b", N: "n" }[san[0]];
  const type = t || (san.startsWith("O-O") ? "k" : "p");
  const rest = t ? san.slice(1) : san;
  // white icons for both sides: readable on the dark panel (the column already says whose move it is)
  return `<i class="fig" style="background-image:url(${pieceUrl("w", type)})"></i>${rest}`;
}

const SAN_RE = /\b(O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?|[a-h]x[a-h][1-8](?:=[QRBN])?[+#]?|[a-h][1-8](?:=[QRBN])?[+#]?)(?![\w])/g;

/** Wrap move/square tokens in (already escaped) coach text so hovering highlights them. */
export function linkify(html) {
  return html.replace(SAN_RE, tok => {
    const sq = (tok.match(/[a-h][1-8]/g) || []).pop();
    if (!sq) return tok;
    const p = { K: "king", Q: "queen", R: "rook", B: "bishop", N: "knight" }[tok[0]] || (tok.startsWith("O-O") ? "king" : "pawn");
    return `<span class="sqlink" data-to="${sq}" title="${tok.startsWith("O-O") ? "castling" : `${p} on ${sq}`}">${tok}</span>`;
  });
}

/** Hovering .mvl / .sqlink inside root highlights squares (and draws an arrow for full moves). */
export function bindSquareHover(root, board) {
  root.addEventListener("pointerover", e => {
    const t = e.target.closest(".mvl, .sqlink");
    if (!t || !root.contains(t)) return;
    const marks = { [t.dataset.to]: "hint" };
    if (t.dataset.from) marks[t.dataset.from] = "hint";
    board._hoverPrev = board._hoverPrev || { marks: board.marks, arrows: board.arrowList };
    board.setMarks(marks);
    if (t.dataset.from) board.setArrows([...board._hoverPrev.arrows, { from: t.dataset.from, to: t.dataset.to, color: "blue" }]);
  });
  root.addEventListener("pointerout", e => {
    const t = e.target.closest(".mvl, .sqlink");
    if (!t || !board._hoverPrev) return;
    board.setMarks(board._hoverPrev.marks); board.setArrows(board._hoverPrev.arrows);
    board._hoverPrev = null;
  });
}

export const NOTATION_HELP = `<details class="nothelp"><summary>How to read moves like \u201cNd6\u201d</summary>
  <div>The capital letter is the piece: <b>K</b> King, <b>Q</b> Queen, <b>R</b> Rook, <b>B</b> Bishop, <b>N</b> Knight.
  No letter means a <b>pawn</b>. Then comes the square it moves to: a letter (column a\u2013h, along the bottom of the board) and a number (row 1\u20138, up the side).
  <b>x</b> means it captures, <b>+</b> is check, <b>#</b> is checkmate, <b>O-O</b> is castling.
  Example: <b>Nd6</b> = Knight moves to d6; <b>exd5</b> = pawn on the e column takes on d5.
  Hover over any move in the coach's text to see it on the board.</div></details>`;
