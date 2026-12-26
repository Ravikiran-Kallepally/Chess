// Puzzle runner (used by: my-mistakes retry, Magnus decks, lessons) + Puzzles view.
import { Board, Chess, sanOf } from "./board.js";
import { moveLabel, linkify, bindSquareHover, NOTATION_HELP } from "./notation.js";
import { api, esc, winPct, hintFor, PIECE, toast, clsBadge, evalText } from "./util.js";

const OK_LOSS = 6; // win% within this of the best move counts as solved

/** Normalise both puzzle sources to one shape. */
export function fromMine(p) {
  return {
    id: p.id, kind: "mine", fen: p.fen, last: p.last, played: p.played, moves: p.moves, pv: p.pv,
    tags: p.themes || [], why: p.why, cls: p.cls, url: p.url, move: p.move, game: p.game, progress: p.progress,
  };
}
export function fromMagnus(p) {
  return {
    id: "mg-" + p.id, kind: "magnus", fen: p.fen, last: p.last, played: p.played, moves: p.moves, pv: p.pv,
    tags: p.tags, threat: p.threat, level: p.level, phase: p.phase, meta: p.game,
  };
}

export class PuzzleRunner {
  constructor(boardEl, panelEl, { onNext, onSolved } = {}) {
    this.panel = panelEl;
    this.onNext = onNext;
    this.onSolved = onSolved;
    this.board = new Board(boardEl, { onMove: (u, f) => this._move(u, f) });
    bindSquareHover(panelEl, this.board);
  }
  _playedArrow() {
    const p = this.pz;
    if (p.kind === "mine") this.board.setArrows([{ from: p.played.slice(0, 2), to: p.played.slice(2, 4), color: "red" }]);
  }

  load(pz, { index = 0, total = 1 } = {}) {
    this.pz = pz; this.tries = 0; this.hints = 0; this.solved = false; this.locked = false;
    this.pos = { index, total };
    const side = pz.fen.split(" ")[1];
    this.side = side;
    this.board.setOrientation(side);
    this.board.setArrows([]);
    this.board.setMarks({});
    this.board.setPosition(pz.fen, pz.last);
    this.board.setMovable(side);
    this._playedArrow();
    this._renderPrompt();
  }

  _header() {
    const p = this.pz, { index, total } = this.pos;
    const who = this.side === "w" ? "White" : "Black";
    const ctx = p.kind === "mine"
      ? `From your game vs <b>${esc(p.game?.opp || "?")}</b> · move ${p.move} ${p.url ? `· <a href="${p.url}" target="_blank">chess.com</a>` : ""}`
      : `Magnus Carlsen (${p.meta.w === "MagnusCarlsen" ? "White" : "Black"}) vs <b>${esc(p.meta.w === "MagnusCarlsen" ? p.meta.b : p.meta.w)}</b>
         · ${p.meta.tc} · ${p.meta.date} · <a href="${p.meta.url}" target="_blank">game</a>`;
    return `<div class="row" style="justify-content:space-between"><span class="muted small">${ctx}</span>
      <span class="muted small">${index + 1} / ${total}</span></div>
      <div class="progressbar" style="margin-top:8px"><div style="width:${100 * (index) / Math.max(1, total)}%"></div></div>
      <h2 style="margin-top:14px">${who} to move</h2>`;
  }

  _renderPrompt(extra = "") {
    const p = this.pz;
    let ask;
    if (p.kind === "mine") {
      ask = `In the game you played ${moveLabel(p.fen, p.played)} ${clsBadge(p.cls)}
        <div style="margin-top:6px">The <b style="color:#f08080">red arrow</b> shows that move. Can you find a better one? Move a piece on the board.</div>`;
    } else {
      ask = p.level === "magnus"
        ? `What did Magnus play here? Any strong move counts, and you get a bonus for matching Magnus.`
        : `Magnus found a strong move here. Can you?`;
      if (p.threat && /[x+]/.test(p.threat)) ask += ` <span class="muted">(Careful: your opponent has a threat.)</span>`;
    }
    this.panel.innerHTML = `<div class="card">${this._header()}
      <div class="coach"><div class="face">&#9822;&#xFE0E;</div><div class="bubble" id="pzMsg">${ask}${extra}</div></div>
      <div class="row" style="margin-top:14px" id="pzBtns">
        <button class="btn" id="pzHint">Hint</button>
        <button class="btn ghost" id="pzShow">Show solution</button>
        <button class="btn ghost" id="pzSkip">Skip</button>
      </div><div class="small" style="margin-top:12px">${NOTATION_HELP}</div></div>`;
    this.panel.querySelector("#pzHint").onclick = () => this._hint();
    this.panel.querySelector("#pzShow").onclick = () => this._reveal();
    this.panel.querySelector("#pzSkip").onclick = () => this.onNext && this.onNext();
  }

  _say(html, buttons) {
    this.panel.querySelector("#pzMsg").innerHTML = html;
    if (buttons) {
      const b = this.panel.querySelector("#pzBtns");
      b.innerHTML = buttons.map((x, i) => `<button class="btn ${x.primary ? "primary" : ""}" data-i="${i}">${x.label}</button>`).join("");
      b.querySelectorAll("button").forEach(btn => btn.onclick = () => buttons[+btn.dataset.i].fn());
    }
  }

  _hint() {
    this.hints++;
    const best = this.pz.moves[0][0];
    if (this.hints === 1) {
      this._say(`<b>Hint:</b> ${hintFor(this.pz.tags)}`);
    } else {
      this.board.setMarks({ [best.slice(0, 2)]: "hint" });
      this._say(`<b>Hint:</b> move the highlighted piece.`);
    }
  }

  _scored(uci) {
    const m = this.pz.moves.find(x => x[0] === uci || x[0].slice(0, 4) === uci.slice(0, 4));
    return m || [uci, sanOf(this.pz.fen, uci), -10000, null];
  }

  async _move(uci, fenBefore) {
    if (this.locked) return;
    const p = this.pz, best = p.moves[0];
    const mine = this._scored(uci);
    const loss = winPct(best[2]) - winPct(mine[2]);
    this.board.setMovable(null);
    this.board.setArrows([]);
    if (loss <= OK_LOSS) return this._success(mine, loss);
    // wrong: show the punishing reply, explain, let them retry
    this.tries++;
    this.locked = true;
    this.board.setMarks({ [uci.slice(2, 4)]: "bad" });
    let text = `${moveLabel(fenBefore, uci)} isn't it.`;
    if (mine[3]) {
      await sleep(550);
      const fenMid = this.board.fen();
      const c = new Chess(fenMid);
      let rep = null;
      try { rep = c.move(mine[3]); } catch { }
      if (rep) {
        const ru = rep.from + rep.to + (rep.promotion || "");
        this.board.play(ru);
        this.board.setArrows([{ from: rep.from, to: rep.to, color: "red" }]);
        const lbl = moveLabel(fenMid, ru);
        if (mine[2] <= -9800) text += `<div style="margin-top:6px">Your opponent answers ${lbl} and is heading for checkmate.</div>`;
        else if (rep.captured) text += `<div style="margin-top:6px">Your opponent answers ${lbl}. You lose your ${PIECE[rep.captured]}.</div>`;
        else text += `<div style="margin-top:6px">Your opponent answers ${lbl}, and you'd be worse off (${evalText(mine[2])}).</div>`;
      }
    }
    if (this.tries === 1 && p.kind === "magnus" && this.onSolved) this.onSolved(p, false);
    if (this.tries === 1 && p.kind === "mine") api("/api/progress", { id: p.id, correct: false });
    this._say(text + ` ${this.tries >= 2 ? "" : "Try again."}`, [
      { label: "Try again", primary: true, fn: () => this._retry() },
      { label: "Hint", fn: () => { this._retry(); this._hint(); } },
      { label: "Show solution", fn: () => this._reveal() },
    ]);
  }

  _retry() {
    this.locked = false;
    this.board.setPosition(this.pz.fen, this.pz.last);
    this.board.setMarks({});
    this.board.setMovable(this.side);
    this._say(`Your move. ${hintFor(this.pz.tags) && this.tries >= 2 ? `<span class="muted">(${hintFor(this.pz.tags)})</span>` : ""}`,
      [{ label: "Hint", fn: () => this._hint() }, { label: "Show solution", fn: () => this._reveal() }]);
  }

  async _success(mine, loss) {
    const p = this.pz, best = p.moves[0];
    this.solved = true;
    this.board.setMarks({ [mine[0].slice(2, 4)]: "good" });
    const first = this.tries === 0 && this.hints === 0;
    let html;
    if (p.kind === "magnus") {
      const matched = mine[0].slice(0, 4) === p.played.slice(0, 4);
      html = matched ? `<b class="good">\u2713 You matched Magnus!</b> ${moveLabel(p.fen, mine[0])}`
        : `<b class="good">\u2713 Strong move:</b> ${moveLabel(p.fen, mine[0])}<div style="margin-top:6px">Magnus played ${moveLabel(p.fen, p.played)}</div>`;
      if (best[0] !== mine[0] && !matched) html += `<div class="muted small" style="margin-top:6px">Engine's top choice: ${moveLabel(p.fen, best[0])}</div>`;
    } else {
      html = `<b class="good">\u2713 Much better!</b> ${moveLabel(p.fen, mine[0])}`;
      if (best[0] !== mine[0]) html += `<div class="muted small" style="margin-top:6px">The engine's favourite was ${moveLabel(p.fen, best[0])}</div>`;
      html += `<div class="small" style="margin-top:8px"><b>What went wrong in the game:</b> ${linkify(esc(p.why || ""))}</div>`;
    }
    html += `<div class="small muted" style="margin-top:8px">Best line: ${linkify(esc(p.pv.join(" ")))}</div>`;
    if (p.kind === "mine") api("/api/progress", { id: p.id, correct: first });
    if (this.onSolved) this.onSolved(p, first);
    this._say(html, [
      { label: "Next \u2192", primary: true, fn: () => this.onNext && this.onNext() },
      { label: "Replay the idea", fn: () => this._playLine(mine[0]) },
    ]);
    await sleep(500);
    this._playLine(mine[0], 2);
  }

  async _playLine(firstUci, plies = 4) {
    // shows the best line from the puzzle position (or after the user's move)
    const p = this.pz;
    const line = firstUci && firstUci.slice(0, 4) !== p.moves[0][0].slice(0, 4) ? null : p.pv;
    if (!line) return;
    this.board.setPosition(p.fen, p.last);
    for (const san of line.slice(0, plies + 1)) {
      await sleep(650);
      if (!this.board.play(san)) break;
    }
  }

  _reveal() {
    const p = this.pz, best = p.moves[0];
    this.locked = true;
    this.board.setPosition(p.fen, p.last);
    this.board.setMovable(null);
    this.board.setArrows([{ from: best[0].slice(0, 2), to: best[0].slice(2, 4), color: "green" }]);
    if (p.kind === "mine" && this.tries === 0) api("/api/progress", { id: p.id, correct: false });
    if (p.kind === "magnus" && this.tries === 0 && this.onSolved) this.onSolved(p, false);
    let html = `The answer (green arrow): ${moveLabel(p.fen, best[0])}<div style="margin-top:6px">${esc(hintFor(p.tags))}</div>`;
    if (p.kind === "magnus") html += `<div style="margin-top:6px">Magnus played ${moveLabel(p.fen, p.played)}</div>`;
    if (p.kind === "mine" && p.why) html += `<div class="small" style="margin-top:8px"><b>In your game:</b> ${linkify(esc(p.why))}</div>`;
    html += `<div class="small muted" style="margin-top:8px">Line: ${linkify(esc(p.pv.join(" ")))}</div>`;
    this._say(html, [
      { label: "Next \u2192", primary: true, fn: () => this.onNext && this.onNext() },
      { label: "Play the line", fn: () => { this.board.setArrows([]); this._playLine(null, 5); } },
      { label: "Try it myself", fn: () => { this.board.setArrows([]); this._retry(); } },
    ]);
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ------------------------------------------------------------------ Puzzles view */

const MG_PROGRESS_KEY = "mgProgress";
export function mgProgress() { try { return JSON.parse(localStorage.getItem(MG_PROGRESS_KEY)) || {}; } catch { return {}; } }
export function saveMg(id, ok) {
  const p = mgProgress(); const e = p[id] || { seen: 0, right: 0 };
  e.seen++; if (ok) e.right++; e.last = Date.now(); p[id] = e;
  localStorage.setItem(MG_PROGRESS_KEY, JSON.stringify(p));
}

export function isDue(p) {
  const pr = p.progress;
  return !pr || (pr.due || 0) <= Date.now() / 1000;
}

/** Run a list of puzzles in the given container. */
export function runSession(root, list, { title = "", onExit } = {}) {
  if (!list.length) {
    root.innerHTML = `<div class="card empty"><h2>Nothing to practise here yet</h2><p>Play some games on chess.com and press <b>Sync games</b>.</p>
      <button class="btn" id="back">Back</button></div>`;
    root.querySelector("#back").onclick = () => onExit && onExit();
    return;
  }
  root.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:12px"><h1>${esc(title)}</h1>
      <span class="row"><span class="muted" id="score"></span><button class="btn ghost" id="exit">\u2190 Back</button></span></div>
    <div class="boardpage"><div id="pzBoard"></div><div class="side" id="pzSide"></div></div>`;
  let i = 0, right = 0, done = 0;
  const score = () => root.querySelector("#score").textContent = done ? `${right}/${done} first try` : "";
  const runner = new PuzzleRunner(root.querySelector("#pzBoard"), root.querySelector("#pzSide"), {
    onNext: () => { i++; if (i < list.length) runner.load(list[i], { index: i, total: list.length }); else finish(); },
    onSolved: (p, ok) => {
      if (runner._counted !== p.id) { runner._counted = p.id; done++; if (ok) right++; score(); }
      if (p.kind === "magnus") saveMg(p.id, ok);
    },
  });
  const finish = () => {
    root.querySelector("#pzSide").innerHTML = `<div class="card"><h2>Session complete \uD83C\uDF89</h2>
      <p>You solved <b>${right}</b> of <b>${done}</b> on the first try.</p>
      <p class="muted">Puzzles you missed will come back sooner. That's how they stick.</p>
      <button class="btn primary" id="again">Back to decks</button></div>`;
    root.querySelector("#again").onclick = () => onExit && onExit();
  };
  root.querySelector("#exit").onclick = () => onExit && onExit();
  runner.load(list[0], { index: 0, total: list.length });
}

function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1));[a[i], a[j]] = [a[j], a[i]]; } return a; }

export async function puzzlesView(root, params = {}) {
  const mine = (await api("/api/puzzles/mine")).map(fromMine);
  const mg = (window.MAGNUS_PUZZLES || []).map(fromMagnus);
  const back = () => puzzlesView(root, {});

  if (params.deck === "game") {
    const list = mine.filter(p => p.game.uuid === params.uuid).sort((a, b) => a.move - b.move);
    return runSession(root, list, { title: "Retry your mistakes from this game", onExit: params.onExit || back });
  }
  if (params.deck === "due") return runSession(root, mine.filter(isDue).slice(0, 15), { title: "Today's practice", onExit: params.onExit || back });
  if (params.list) return runSession(root, params.list, { title: params.title, onExit: params.onExit || back });

  const due = mine.filter(isDue);
  const mp = mgProgress();
  const lv = l => mg.filter(p => p.level === l);
  const unseen = l => lv(l).filter(p => !mp[p.id]);
  const decks = [
    { key: "due", title: "Today's practice", sub: "Your own mistakes that are due for review", n: due.length, list: () => due.slice(0, 15), hl: true },
    { key: "mine", title: "All my mistakes", sub: "Every mistake and blunder from your games", n: mine.length, list: () => shuffle(mine).slice(0, 20) },
    { key: "beg", title: "Magnus · Beginner", sub: "One clear winning move: tactics and defence", n: lv("beginner").length, list: () => shuffle(unseen("beginner").length ? unseen("beginner") : lv("beginner")).slice(0, 10) },
    { key: "int", title: "Magnus · Intermediate", sub: "Find the strong move in his positions", n: lv("intermediate").length, list: () => shuffle(unseen("intermediate").length ? unseen("intermediate") : lv("intermediate")).slice(0, 10) },
    { key: "mag", title: "Guess Magnus's move", sub: "Quiet positions. Think like a world champion.", n: lv("magnus").length, list: () => shuffle(unseen("magnus").length ? unseen("magnus") : lv("magnus")).slice(0, 10) },
  ];
  const solvedMg = Object.values(mp).filter(e => e.right).length;
  root.innerHTML = `<h1>Puzzles</h1><p class="muted">Missed puzzles come back after 10 minutes, then after 1, 3, 7, 16 and 35 days once you solve them (spaced repetition).
    Magnus puzzles solved: <b>${solvedMg}</b> / ${mg.length}.</p>
    <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(240px,1fr))">
    ${decks.map((d, i) => `<div class="card deck ${d.hl ? "hl" : ""}" data-i="${i}"><div class="big">${d.n}</div><h3>${d.title}</h3><div class="muted small">${d.sub}</div></div>`).join("")}
    </div>
    <h2 style="margin-top:26px">By theme</h2><div class="row" id="themes"></div>`;
  root.querySelectorAll(".deck").forEach(c => c.onclick = () => {
    const d = decks[+c.dataset.i];
    runSession(root, d.list(), { title: d.title, onExit: back });
  });
  const tagCount = {};
  [...mine, ...mg.filter(p => p.level !== "magnus")].forEach(p => p.tags.forEach(t => tagCount[t] = (tagCount[t] || 0) + 1));
  const T = root.querySelector("#themes");
  Object.entries(tagCount).filter(([t]) => !["positional", "capture", "check"].includes(t)).sort((a, b) => b[1] - a[1]).forEach(([t, n]) => {
    const b = document.createElement("button");
    b.className = "btn sm"; b.textContent = `${t.replace(/-/g, " ")} (${n})`;
    b.onclick = () => runSession(root, shuffle([...mine, ...mg].filter(p => p.tags.includes(t) && p.level !== "magnus")).slice(0, 12), { title: t.replace(/-/g, " "), onExit: back });
    T.appendChild(b);
  });
}
