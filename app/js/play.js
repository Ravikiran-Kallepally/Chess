// Play vs bot with a live coach that warns before blunders.
import { Board } from "./board.js";
import { moveLabel, linkify, bindSquareHover, NOTATION_HELP } from "./notation.js";
import { api, esc, clsBadge, evalText, $ } from "./util.js";

const LS = "playSettings";

export async function playView(root, go) {
  const st = await api("/api/state");
  const s = Object.assign({ level: 2, color: "w", book: true, coach: true }, JSON.parse(localStorage.getItem(LS) || "{}"));
  root.innerHTML = `
  <div class="boardpage">
    <div><div id="board"></div></div>
    <div class="side">
      <div class="card" id="setup">
        <h2>Play &amp; Coach</h2>
        <p class="muted small">Practise against a bot at your level. With the coach on, it stops you before a blunder and explains why.</p>
        <div class="grid" style="grid-template-columns:1fr 1fr;gap:10px">
          <label>Bot strength<br><select id="lvl">${Object.entries(st.bot_elo).map(([l, e]) =>
            `<option value="${l}" ${+l === +s.level ? "selected" : ""}>Level ${l} (~${e})</option>`).join("")}</select></label>
          <label>You play<br><select id="col"><option value="w">White</option><option value="b">Black</option><option value="r">Random</option></select></label>
        </div>
        <label class="row" style="margin-top:10px"><input type="checkbox" id="coachOn" ${s.coach ? "checked" : ""}> Coach warns me before mistakes</label>
        <label class="row"><input type="checkbox" id="bookOn" ${s.book ? "checked" : ""}> Bot plays Magnus's openings</label>
        <button class="btn primary" id="start" style="margin-top:12px">Start game</button>
      </div>
      <div class="card" id="live" hidden>
        <div class="row" style="justify-content:space-between"><b id="vs"></b><span class="muted small" id="evalTxt"></span></div>
        <div class="coach" style="margin-top:10px"><div class="face">&#9822;&#xFE0E;</div><div class="bubble" id="coach">Good luck!</div></div>
        <div class="row" style="margin-top:12px" id="coachBtns"></div>
        <div class="row" style="margin-top:12px">
          <button class="btn" id="hint">Hint</button><button class="btn" id="undo">Take back</button>
          <button class="btn ghost" id="resign">Resign</button><button class="btn ghost" id="newg">New game</button>
        </div>
        <div class="small muted" id="pgn" style="margin-top:12px;max-height:120px;overflow:auto"></div>
      </div>
    </div>
  </div>`;
  $("#col", root).value = s.color;
  let me = "w", level = 2, coachOn = true, bookOn = true, busy = false, over = false, saved = 0;
  const board = new Board($("#board", root), { movable: null, onMove: (u, f, m) => onUser(u, f, m) });
  bindSquareHover($("#live", root), board);
  $("#pgn", root).insertAdjacentHTML("beforebegin", `<div class="small" style="margin-top:10px">${NOTATION_HELP}</div>`);

  const say = (html, btns = []) => {
    $("#coach", root).innerHTML = html;
    const b = $("#coachBtns", root);
    b.innerHTML = btns.map((x, i) => `<button class="btn ${x.primary ? "primary" : ""}" data-i="${i}">${x.label}</button>`).join("");
    b.querySelectorAll("button").forEach(n => n.onclick = () => btns[+n.dataset.i].fn());
  };
  const pgnEl = () => $("#pgn", root).textContent = board.chess.pgn();

  $("#start", root).onclick = () => {
    level = +$("#lvl", root).value; coachOn = $("#coachOn", root).checked; bookOn = $("#bookOn", root).checked;
    const c = $("#col", root).value;
    localStorage.setItem(LS, JSON.stringify({ level, color: c, coach: coachOn, book: bookOn }));
    me = c === "r" ? (Math.random() < .5 ? "w" : "b") : c;
    over = false; saved = 0;
    board.chess.reset(); board.lastMove = null;
    board.setOrientation(me); board.setArrows([]); board.setMarks({});
    $("#setup", root).hidden = true; $("#live", root).hidden = false;
    $("#vs", root).textContent = `You (${me === "w" ? "White" : "Black"}) vs Bot level ${level} (~${st.bot_elo[level]})`;
    say(coachOn ? "I'm watching. If a move would lose material, I'll stop you and explain. Remember: <b>checks, captures, threats</b>." : "Good luck!");
    pgnEl();
    if (me === "w") board.setMovable(me); else botMove();
  };
  $("#newg", root).onclick = () => { $("#setup", root).hidden = false; $("#live", root).hidden = true; board.setMovable(null); };
  $("#resign", root).onclick = () => finish("You resigned.");
  $("#undo", root).onclick = () => {
    if (busy) return;
    board.chess.undo(); if (board.chess.turn() !== me) board.chess.undo();
    board.lastMove = null; board.setArrows([]); board.render(); board.setMovable(me); over = false; pgnEl();
    say("Took it back. Take your time.");
  };
  $("#hint", root).onclick = async () => {
    if (busy || board.turn() !== me) return;
    const a = await api("/api/analyse", { fen: board.fen(), depth: 12, multipv: 1 });
    const u = a.lines?.[0]?.uci?.[0];
    if (u) { board.setMarks({ [u.slice(0, 2)]: "hint" }); say(`Try moving the highlighted piece. Ask yourself what it could attack.`); }
  };

  async function onUser(uci, fenBefore, mv) {
    board.setMovable(null); board.setMarks({}); board.setArrows([]);
    pgnEl();
    if (checkEnd()) return;
    if (coachOn) {
      busy = true;
      say(`<span class="muted">Coach is checking your move\u2026</span>`);
      const res = await api("/api/explain", { fen: fenBefore, uci });
      busy = false;
      $("#evalTxt", root).textContent = evalText(me === "w" ? res.eval : -res.eval) + " for you";
      if (["mistake", "blunder", "miss"].includes(res.cls)) {
        saved++;
        board.setArrows([{ from: uci.slice(0, 2), to: uci.slice(2, 4), color: "red" }]);
        say(`${clsBadge(res.cls)} <b>Wait!</b> ${moveLabel(fenBefore, uci)}<div style="margin-top:6px">${linkify(esc(res.why || "That move makes your position a lot worse."))}</div>
            <span class="muted small">Want to try a different move?</span>`, [
          { label: "Take it back", primary: true, fn: () => { board.setArrows([]); board.chess.undo(); board.lastMove = null; board.render(); board.setMovable(me); pgnEl(); say("Good. Look again: what does your opponent want to do?"); } },
          { label: "Show me a better move", fn: () => { board.chess.undo(); board.lastMove = null; board.render(); board.setArrows([{ from: res.bestUci.slice(0, 2), to: res.bestUci.slice(2, 4), color: "green" }]); board.setMovable(me); pgnEl(); say(`Better (green arrow): ${moveLabel(fenBefore, res.bestUci)}<div style="margin-top:6px">Play it, or find your own.</div>`); } },
          { label: "Play it anyway", fn: () => { say("OK, let's see what happens."); botMove(); } },
        ]);
        return;
      }
      if (res.cls === "best") say(`${clsBadge("best")} ${moveLabel(fenBefore, uci)}<div style="margin-top:6px">The best move!</div>`);
      else if (res.cls === "inaccuracy") say(`${clsBadge("inaccuracy")} ${moveLabel(fenBefore, uci)}<div style="margin-top:6px">OK, but better was ${moveLabel(fenBefore, res.bestUci)}</div>`);
      else say(`${clsBadge(res.cls)} ${moveLabel(fenBefore, uci)}`);
    }
    botMove();
  }

  async function botMove() {
    if (over) return;
    busy = true;
    await new Promise(r => setTimeout(r, 350));
    const res = await api("/api/bot", { fen: board.fen(), level, book: bookOn });
    busy = false;
    if (res.uci) board.play(res.uci);
    if (res.book) $("#evalTxt", root).textContent = "Bot: Magnus opening";
    pgnEl();
    if (checkEnd()) return;
    board.setMovable(me);
  }

  function checkEnd() {
    const c = board.chess;
    if (!c.isGameOver()) return false;
    let msg = "Draw.";
    if (c.isCheckmate()) msg = c.turn() === me ? "Checkmate. The bot wins." : "Checkmate! You win! \uD83C\uDF89";
    finish(msg);
    return true;
  }

  async function finish(msg) {
    over = true; board.setMovable(null);
    const result = board.chess.isCheckmate() ? (board.chess.turn() === me ? (me === "w" ? "0-1" : "1-0") : (me === "w" ? "1-0" : "0-1"))
      : /resign/.test(msg) ? (me === "w" ? "0-1" : "1-0") : "1/2-1/2";
    say(`<b>${msg}</b> ${coachOn && saved ? `The coach stopped ${saved} mistake${saved > 1 ? "s" : ""} this game.` : ""}`, [
      { label: "Review this game", primary: true, fn: () => reviewIt(result) },
      { label: "New game", fn: () => $("#newg", root).click() },
    ]);
  }

  async function reviewIt(result) {
    say(`<span class="muted">Analysing the game\u2026</span>`);
    const pgn = `[White "${me === "w" ? st.user : "Bot L" + level}"]\n[Black "${me === "b" ? st.user : "Bot L" + level}"]\n[Result "${result}"]\n\n${board.chess.pgn()} ${result}`;
    const data = await api("/api/review_pgn", { pgn, color: me, result });
    go("review", { data, back: "play" });
  }
}
