// Interactive chessboard: click-click or drag, legal-move dots, arrows, highlights.
import { Chess } from "../vendor/chess.js";

// cburnett piece set (CC BY-SA 3.0, see vendor/pieces/LICENSE.txt)
const PIECE_BASE = new URL("../vendor/pieces/", import.meta.url).href;
export const pieceUrl = (color, type) => `${PIECE_BASE}${color}${type.toUpperCase()}.svg`;
const pieceImg = (color, type) => `url(${pieceUrl(color, type)})`;
const FILES = "abcdefgh";

export class Board {
  /**
   * opts.onMove(uci, fenBefore, moveObj) -> called after a user move is played on the board.
   * opts.movable: 'w' | 'b' | 'both' | null
   */
  constructor(el, opts = {}) {
    this.el = el;
    this.opts = opts;
    this.orientation = opts.orientation || "w";
    this.movable = opts.movable ?? null;
    this.chess = new Chess();
    this.sel = null;
    this.marks = {};
    this.lastMove = null;
    this.arrowList = [];
    el.innerHTML = `<div class="board-wrap"><div class="board"></div><svg class="arrows" viewBox="0 0 800 800"></svg></div>`;
    this.wrap = el.querySelector(".board-wrap");
    this.grid = el.querySelector(".board");
    this.svg = el.querySelector("svg.arrows");
    this._bindPointer();
    new ResizeObserver(() => this._sizePieces()).observe(this.wrap);
    this.render();
  }

  fen() { return this.chess.fen(); }
  turn() { return this.chess.turn(); }

  setPosition(fen, lastMove = null) {
    this.chess.load(fen);
    this.lastMove = lastMove; // "e2e4"
    this.sel = null;
    this.render();
  }
  setOrientation(c) { this.orientation = c; this.render(); }
  setMovable(m) { this.movable = m; this.sel = null; this.render(); }
  setMarks(m) { this.marks = m || {}; this.render(); }     // {e4: 'hint'|'good'|'bad'}
  setArrows(list) { this.arrowList = list || []; this._drawArrows(); } // [{from,to,color}]

  /** play a move programmatically (uci or san). returns move object or null */
  play(move) {
    let m = null;
    try {
      m = typeof move === "string" && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move)
        ? this.chess.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] || "q" })
        : this.chess.move(move);
    } catch { m = null; }
    if (m) { this.lastMove = m.from + m.to; this.sel = null; this.render(); }
    return m;
  }

  _squares() {
    const out = [];
    for (let r = 7; r >= 0; r--) for (let f = 0; f < 8; f++) out.push(FILES[f] + (r + 1));
    return this.orientation === "w" ? out : out.reverse();
  }

  render() {
    const sqs = this._squares();
    const dests = this.sel ? this.chess.moves({ square: this.sel, verbose: true }) : [];
    const destMap = Object.fromEntries(dests.map(d => [d.to, d]));
    const inCheck = this.chess.inCheck();
    const turn = this.chess.turn();
    let html = "";
    sqs.forEach((s, i) => {
      const f = FILES.indexOf(s[0]), r = +s[1] - 1;
      const light = (f + r) % 2 === 1;
      const p = this.chess.get(s);
      const cls = ["sq", light ? "l" : "d"];
      if (this.lastMove && (this.lastMove.slice(0, 2) === s || this.lastMove.slice(2, 4) === s)) cls.push("last");
      if (this.sel === s) cls.push("sel");
      if (this.marks[s]) cls.push(this.marks[s]);
      if (inCheck && p && p.type === "k" && p.color === turn) cls.push("check");
      let inner = "";
      const col = i % 8, row = Math.floor(i / 8);
      if (row === 7) inner += `<span class="coord f">${s[0]}</span>`;
      if (col === 0) inner += `<span class="coord r">${s[1]}</span>`;
      if (p) inner += `<span class="pc" data-sq="${s}" style="background-image:${pieceImg(p.color, p.type)}"></span>`;
      if (destMap[s]) inner += destMap[s].captured ? `<span class="ring"></span>` : `<span class="dot"></span>`;
      html += `<div class="${cls.join(" ")}" data-sq="${s}">${inner}</div>`;
    });
    this.grid.innerHTML = html;
    this._sizePieces();
    this._drawArrows();
  }

  _sizePieces() {
    const size = this.wrap.clientWidth / 8;
    this.pieceSize = size;
    this.grid.querySelectorAll(".coord").forEach(c => c.style.fontSize = Math.max(12, size * 0.2) + "px");
  }

  _center(sq) {
    const f = FILES.indexOf(sq[0]), r = +sq[1] - 1;
    const x = this.orientation === "w" ? f : 7 - f;
    const y = this.orientation === "w" ? 7 - r : r;
    return [x * 100 + 50, y * 100 + 50];
  }

  _drawArrows() {
    const defs = `<defs>${["#7c6cf0", "#0aac23", "#dc3c3d", "#e76624", "#338ced"].map((c, i) =>
      `<marker id="ah${i}${this._uid()}" markerWidth="4" markerHeight="4" refX="2.2" refY="2" orient="auto"><path d="M0,0 L4,2 L0,4 z" fill="${c}"/></marker>`).join("")}</defs>`;
    const idx = { purple: 0, green: 1, red: 2, orange: 3, blue: 4 };
    const hex = ["#7c6cf0", "#0aac23", "#dc3c3d", "#e76624", "#338ced"];
    const body = this.arrowList.map(a => {
      const [x1, y1] = this._center(a.from), [x2, y2] = this._center(a.to);
      const i = idx[a.color || "purple"] ?? 0;
      const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
      const ex = x2 - dx / len * 28, ey = y2 - dy / len * 28;
      return `<line x1="${x1}" y1="${y1}" x2="${ex}" y2="${ey}" stroke="${hex[i]}" stroke-width="16" stroke-linecap="round" opacity=".85" marker-end="url(#ah${i}${this._uid()})"/>`;
    }).join("");
    this.svg.innerHTML = defs + body;
  }
  _uid() { return this.__uid || (this.__uid = Math.random().toString(36).slice(2, 7)); }

  _canMove(sq) {
    const p = this.chess.get(sq);
    if (!p || !this.movable) return false;
    if (p.color !== this.chess.turn()) return false;
    return this.movable === "both" || this.movable === p.color;
  }

  _sqFromPoint(x, y) {
    const r = this.wrap.getBoundingClientRect();
    if (x < r.left || y < r.top || x > r.right || y > r.bottom) return null;
    const col = Math.floor((x - r.left) / (r.width / 8)), row = Math.floor((y - r.top) / (r.height / 8));
    return this._squares()[row * 8 + col];
  }

  _bindPointer() {
    let drag = null;
    this.wrap.addEventListener("pointerdown", e => {
      if (e.button !== 0) return;
      const sq = this._sqFromPoint(e.clientX, e.clientY);
      if (!sq) return;
      if (this.sel && this.sel !== sq && this._tryMove(this.sel, sq)) return;
      if (this._canMove(sq)) {
        this.sel = sq;
        this.render();
        const pc = this.grid.querySelector(`.pc[data-sq="${sq}"]`);
        if (pc) {
          const ghost = pc.cloneNode(true);
          ghost.classList.add("drag-ghost");
          ghost.style.width = ghost.style.height = this.pieceSize + "px";
          ghost.style.left = e.clientX + "px"; ghost.style.top = e.clientY + "px";
          ghost.style.display = "none";
          document.body.appendChild(ghost);
          drag = { from: sq, ghost, pc, x: e.clientX, y: e.clientY, moved: false };
          this.wrap.setPointerCapture(e.pointerId);
        }
      } else {
        this.sel = null; this.render();
      }
    });
    this.wrap.addEventListener("pointermove", e => {
      if (!drag) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
      drag.moved = true;
      drag.ghost.style.display = "";
      drag.pc.classList.add("dragging");
      drag.ghost.style.left = e.clientX + "px"; drag.ghost.style.top = e.clientY + "px";
    });
    const end = e => {
      if (!drag) return;
      const d = drag; drag = null;
      d.ghost.remove();
      d.pc.classList.remove("dragging");
      if (!d.moved) return; // treat as click-select
      const to = this._sqFromPoint(e.clientX, e.clientY);
      if (!to || to === d.from || !this._tryMove(d.from, to)) { this.render(); }
    };
    this.wrap.addEventListener("pointerup", end);
    this.wrap.addEventListener("pointercancel", end);
  }

  _tryMove(from, to) {
    const legal = this.chess.moves({ square: from, verbose: true }).filter(m => m.to === to);
    if (!legal.length) return false;
    if (legal.some(m => m.promotion)) {
      this._askPromotion(this.chess.get(from).color).then(pr => { if (pr) this._commit(from, to, pr); else this.render(); });
      return true;
    }
    this._commit(from, to);
    return true;
  }

  _askPromotion(color) {
    return new Promise(res => {
      const box = document.createElement("div");
      box.className = "promo";
      box.innerHTML = "qrbn".split("").map(p => `<button data-p="${p}"><span class="pc" style="background-image:${pieceImg(color, p)}"></span></button>`).join("");
      box.addEventListener("pointerdown", e => {
        e.stopPropagation();
        const b = e.target.closest("button");
        box.remove();
        res(b ? b.dataset.p : null);
      });
      this.wrap.appendChild(box);
    });
  }

  _commit(from, to, promotion) {
    const uci = from + to + (promotion || "");
    const fenBefore = this.chess.fen();
    const m = this.play(uci);
    // handler sees the move already on the board; it may call setPosition(fenBefore) to undo
    if (m && this.opts.onMove) this.opts.onMove(uci, fenBefore, m);
  }
}

export function sanOf(fen, uci) {
  const c = new Chess(fen);
  try { return c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || "q" }).san; } catch { return uci; }
}

export function fenAfter(fen, uci) {
  const c = new Chess(fen);
  try { c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || "q" }); } catch { return null; }
  return c.fen();
}

export { Chess };
