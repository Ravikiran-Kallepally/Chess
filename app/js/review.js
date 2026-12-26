// Game list + Game Review (eval graph, classified moves, coach, Magnus book, explore, retry)
import { Board, Chess } from "./board.js";
import { moveLabel, linkify, bindSquareHover, NOTATION_HELP, figurine } from "./notation.js";
import { evalGraph } from "./charts.js";
import { api, esc, winPct, clsBadge, CLS_LABEL, CLS_MARK, evalText, resultPill, timeAgo, $ } from "./util.js";

const CLS_COLOR = { inaccuracy: "#fbb315", mistake: "#f18a59", miss: "#e05d9a", blunder: "#dc3c3d" };

export async function gamesView(root, go) {
  const games = await api("/api/games");
  if (!games.length) {
    root.innerHTML = `<div class="card empty"><h2>No reviewed games yet</h2><p>Press <b>Sync games</b> to download and analyse your chess.com games.</p></div>`;
    return;
  }
  root.innerHTML = `<h1>Game Review</h1><p class="muted">Every game you play is analysed by Stockfish. Open one to replay it with coaching, or retry your mistakes.</p>
  <div class="card" style="padding:6px 10px"><table class="t"><thead><tr><th>When</th><th>Opponent</th><th>Result</th><th>Accuracy</th>
  <th>Blunders</th><th>Opening</th><th>Type</th><th></th></tr></thead><tbody>
  ${games.map((g, i) => {
    const s = g.stats[g.color];
    return `<tr class="click" data-i="${i}"><td class="muted">${timeAgo(g.end_time)}</td>
      <td>${g.color === "w" ? "\u25CB" : "\u25CF"} ${esc(g.opp)} <span class="muted">(${g.opp_rating})</span></td>
      <td>${resultPill(g.result)}</td><td>${s.accuracy ?? "-"}</td><td>${g.my_blunders}</td>
      <td class="muted small">${esc(g.opening).slice(0, 38)}</td><td class="muted">${g.time_class}</td>
      <td>${g.n_puzzles ? `<button class="btn sm" data-retry="${i}">Retry ${g.n_puzzles}</button>` : ""}</td></tr>`;
  }).join("")}</tbody></table></div>`;
  root.querySelectorAll("tr.click").forEach(tr => tr.onclick = e => {
    const g = games[+tr.dataset.i];
    if (e.target.dataset.retry !== undefined) go("puzzles", { deck: "game", uuid: g.uuid, onExit: () => go("games") });
    else go("review", { uuid: g.uuid });
  });
}

export async function reviewView(root, params, go) {
  const r = params.data || await api(`/api/review/${params.uuid}`);
  const me = r.color;
  // positions
  const c = new Chess();
  const fens = [c.fen()];
  for (const m of r.moves) { c.move({ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), promotion: m.uci[4] || "q" }); fens.push(c.fen()); }
  const wp = [50, ...r.moves.map(m => winPct(m.eval))];
  let cur = params.ply ?? -1; // index into moves; -1 = start position
  let exploring = null; // {fen, line:[san], baseCur}

  const sMe = r.stats[me], sOpp = r.stats[me === "w" ? "b" : "w"];
  const myName = me === "w" ? r.white : r.black;
  const oppName = me === "w" ? r.black : r.white;
  const nPz = r.puzzles?.length || 0;

  const K = ["best", "excellent", "good", "inaccuracy", "mistake", "miss", "blunder"];
  const KC = { best: "var(--c-best)", excellent: "var(--c-excellent)", good: "var(--c-good)", inaccuracy: "var(--c-inaccuracy)", mistake: "var(--c-mistake)", miss: "var(--c-miss)", blunder: "var(--c-blunder)" };
  root.innerHTML = `
  <div class="pagehead">
    <h1>${esc(myName)} vs ${esc(oppName)} ${resultPill(r.result)}
      <span class="muted small" style="font-weight:400">&nbsp;${esc(r.opening || "")} · ${r.time_class} · ${r.date}</span></h1>
    <span class="row">${nPz && !params.data ? `<button class="btn primary sm" id="retry">\u21BB Retry my ${nPz} mistakes</button>` : ""}
      ${r.url ? `<a class="btn ghost sm" href="${r.url}" target="_blank">chess.com \u2197</a>` : ""}
      <button class="btn ghost sm" id="back">\u2190 Games</button></span>
  </div>
  <div class="boardpage">
    <div>
      <div class="evalwrap"><div class="evalbar" id="evalbar"><div class="fill"></div><div class="num"></div></div><div id="board"></div></div>
      <div class="row" style="justify-content:center;margin-top:8px">
        <button class="btn" id="first" title="Start">\u23EE</button><button class="btn" id="prev" title="Previous (\u2190)">\u25C0</button>
        <button class="btn" id="next" title="Next (\u2192)">\u25B6</button><button class="btn" id="last" title="End">\u23ED</button>
        <button class="btn primary" id="nextMistake">Next mistake \u2192</button>
        <button class="btn ghost" id="flip">Flip</button>
      </div>
    </div>
    <div class="side fit">
      <div class="card tight"><div class="coach"><div class="face">&#9822;&#xFE0E;</div><div class="bubble" id="coach"></div></div>
        <div id="book" class="small" style="margin-top:8px"></div></div>
      <div class="card tight">
        <div class="ministats">
          <div></div><div class="h">Acc.</div>${K.map(k => `<div class="h" style="color:${KC[k]}" title="${CLS_LABEL[k]}">${CLS_MARK[k] || "\u2713"}</div>`).join("")}
          <div class="rl">You</div><div class="acc">${sMe.accuracy ?? "-"}</div>${K.map(k => `<div>${sMe.counts[k] || 0}</div>`).join("")}
          <div class="rl" title="${esc(oppName)}">Opp.</div><div class="acc">${sOpp.accuracy ?? "-"}</div>${K.map(k => `<div>${sOpp.counts[k] || 0}</div>`).join("")}
        </div>
        <div id="graph" style="margin-top:8px"></div>
      </div>
      <div class="card tight grow"><div class="moves" id="moves"></div>
        <div class="muted small" style="margin-top:6px">\u2190 \u2192 keys step through the game. Move any piece to try your own idea.</div>
        <div class="small">${NOTATION_HELP}</div></div>
    </div>
  </div>`;

  const board = new Board($("#board", root), { orientation: me, movable: "both", onMove: (u, f, m) => explore(u, f, m) });
  bindSquareHover(root.querySelector(".side"), board);
  $("#back", root).onclick = () => go(params.back || "games");
  if ($("#retry", root)) $("#retry", root).onclick = () => go("puzzles", { deck: "game", uuid: r.uuid, onExit: () => go("review", { uuid: r.uuid, ply: cur }) });
  $("#first", root).onclick = () => goto(-1);
  $("#prev", root).onclick = () => goto(cur - 1);
  $("#next", root).onclick = () => goto(cur + 1);
  $("#last", root).onclick = () => goto(r.moves.length - 1);
  $("#flip", root).onclick = () => board.setOrientation(board.orientation === "w" ? "b" : "w");
  $("#nextMistake", root).onclick = () => {
    const i = r.moves.findIndex((m, j) => j > cur && m.color === me && ["mistake", "miss", "blunder"].includes(m.cls));
    goto(i >= 0 ? i : r.moves.length - 1);
  };
  const keyH = e => {
    if (!document.body.contains(root.querySelector("#board"))) return document.removeEventListener("keydown", keyH);
    if (e.key === "ArrowLeft") goto(cur - 1);
    if (e.key === "ArrowRight") goto(cur + 1);
  };
  document.addEventListener("keydown", keyH);

  // move list
  const movesEl = $("#moves", root);
  let html = "";
  r.moves.forEach((m, i) => {
    if (i % 2 === 0) html += `<div class="n">${i / 2 + 1}.</div>`;
    const mk = ["inaccuracy", "mistake", "miss", "blunder"].includes(m.cls) ? CLS_MARK[m.cls] : "";
    html += `<div class="m" data-i="${i}"><span>${figurine(esc(m.san), m.color)}</span><span class="mk ${m.cls}">${mk}</span></div>`;
  });
  if (r.moves.length && r.moves[0].color === "b") html = `<div class="n">1.</div><div></div>` + html;
  movesEl.innerHTML = html;
  movesEl.querySelectorAll(".m").forEach(n => n.onclick = () => goto(+n.dataset.i));

  const marks = r.moves.map((m, i) => ({ i: i + 1, m })).filter(x => x.m.color === me && CLS_COLOR[x.m.cls])
    .map(x => ({ i: x.i, color: CLS_COLOR[x.m.cls] }));
  const labels = ["Start", ...r.moves.map((m, i) => `${Math.floor(i / 2) + 1}${m.color === "w" ? "." : "..."} ${esc(m.san)} · ${CLS_LABEL[m.cls]} · ${evalText(m.eval)}`)];

  function setEval(cp) {
    const bar = $("#evalbar", root);
    const flip = board.orientation === "b";
    bar.style.transform = flip ? "rotate(180deg)" : "";
    bar.querySelector(".fill").style.height = winPct(cp) + "%";
    const num = bar.querySelector(".num");
    num.textContent = evalText(cp);
    const whiteAhead = cp >= 0;
    num.style.cssText = `${whiteAhead ? "bottom:2px;color:#222" : "top:2px;color:#eee"};${flip ? "transform:rotate(180deg)" : ""}`;
  }

  async function goto(i) {
    i = Math.max(-1, Math.min(r.moves.length - 1, i));
    cur = i; exploring = null;
    const m = r.moves[i];
    board.setPosition(fens[i + 1], m ? m.uci : null);
    // draw the move as an arrow so it's easy to see which piece moved where
    board.setArrows(m ? [{ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4),
      color: ["mistake", "miss", "blunder"].includes(m.cls) ? "red" : ["best", "excellent"].includes(m.cls) ? "green" : "purple" }] : []);
    setEval(m ? m.eval : 20);
    evalGraph($("#graph", root), wp, { marks, cur: i + 1, onPick: k => goto(k - 1), labels, height: 64 });
    movesEl.querySelectorAll(".m").forEach(n => n.classList.toggle("cur", +n.dataset.i === i));
    const curEl = movesEl.querySelector(".m.cur");
    if (curEl) curEl.scrollIntoView({ block: "nearest" });
    coachFor(m, i);
    bookFor(i);
  }

  function coachFor(m, i) {
    const el = $("#coach", root);
    if (!m) {
      el.innerHTML = `Let's go through this game. Your accuracy was <b>${sMe.accuracy ?? "-"}</b>.
        ${sMe.counts.blunder ? `You made <b>${sMe.counts.blunder}</b> blunder${sMe.counts.blunder > 1 ? "s" : ""}. Press <b>Next mistake</b> to jump to them.` : "No blunders. Great job!"}
        ${nPz ? `When you're done, press <b>Retry my ${nPz} mistakes</b> to practise playing the right moves.` : ""}`;
      return;
    }
    const mine = m.color === me;
    const who = mine ? "You" : esc(oppName);
    const n = `${Math.floor(i / 2) + 1}${m.color === "w" ? "." : "..."}`;
    let t = `<div class="row" style="margin-bottom:4px">${clsBadge(m.cls)} <span class="muted small">Move ${n.replace(/\.+$/, "")} · ${mine ? "you" : who}
      ${m.spent != null ? ` · ${m.spent}s` : ""} · ${evalText(m.eval)}</span></div>
      <div style="margin-bottom:6px">${moveLabel(fens[i], m.uci)}</div>`;
    if (m.why) t += linkify(esc(m.why));
    else if (m.cls === "best") t += mine ? "The best move. Excellent!" : `${who} played the best move.`;
    else if (m.cls === "excellent") t += "Very good move, almost the engine's top choice.";
    else if (m.cls === "good") t += `Good move. ${m.bestUci && m.best !== m.san ? `Slightly better: ${moveLabel(fens[i], m.bestUci)}` : ""}`;
    else if (m.cls === "forced") t += "The only legal move.";
    if (m.best && m.best !== m.san && !["best", "forced", "good"].includes(m.cls))
      t += `<div class="row" style="margin-top:10px"><button class="btn sm" id="showBest">Show the best move</button>
            <button class="btn sm ghost" id="tryHere">Let me try</button></div>`;
    if (mine && m.spent != null && m.spent < 3 && ["mistake", "blunder", "miss"].includes(m.cls))
      t += `<div class="small muted" style="margin-top:8px">You spent only ${m.spent}s on this move. Slow down when pieces can be taken.</div>`;
    el.innerHTML = t;
    const sb = $("#showBest", root);
    if (sb) sb.onclick = () => {
      board.setPosition(fens[i], i > 0 ? r.moves[i - 1].uci : null);
      board.setArrows([{ from: m.bestUci.slice(0, 2), to: m.bestUci.slice(2, 4), color: "green" },
                       { from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), color: "red" }]);
      sb.outerHTML = `<div style="margin-top:4px"><b class="good">Best (green):</b> ${moveLabel(fens[i], m.bestUci)}<br>
        <b class="bad">Played (red):</b> ${moveLabel(fens[i], m.uci)}</div>`;
    };
    const th = $("#tryHere", root);
    if (th) th.onclick = () => {
      board.setPosition(fens[i], i > 0 ? r.moves[i - 1].uci : null);
      board.setArrows([]);
      exploring = { tryAt: i };
      board.setArrows([{ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), color: "red" }]);
      el.innerHTML = `Your turn: find a better move than ${moveLabel(fens[i], m.uci)} (red arrow). Make it on the board.`;
    };
  }

  async function bookFor(i) {
    const el = $("#book", root);
    el.innerHTML = "";
    if (i + 1 >= 24) return;
    const fen = fens[i + 1];
    try {
      const opts = await api("/api/book", { fen });
      if (cur !== i) return;
      if (opts.length) {
        el.innerHTML = `<b>What Magnus plays here</b> <span class="muted">(from ${opts.reduce((a, o) => a + o.games, 0)} of his games)</span>: ` +
          `<div style="display:flex;flex-wrap:wrap;gap:4px 10px;margin-top:4px">` +
          opts.slice(0, 3).map(o => `<span>${moveLabel(fen, o.uci)} <span class="muted" title="played in ${o.pct}% of his games here; he scored ${o.score}%">${o.pct}%</span></span>`).join("") + `</div>`;
      } else if (i + 1 <= 16) {
        el.innerHTML = `<span class="muted">Magnus never reached this position. You've left his opening paths.</span>`;
      }
    } catch { }
  }

  async function explore(uci, fenBefore, mv) {
    board.setArrows([]);
    const el = $("#coach", root);
    const tryAt = exploring && exploring.tryAt;
    el.innerHTML = `<span class="muted">Thinking\u2026</span>`;
    const res = await api("/api/explain", { fen: fenBefore, uci });
    setEval(res.eval);
    let t = `<div class="row" style="margin-bottom:4px">${clsBadge(res.cls)} <span class="muted small">your idea · ${evalText(res.eval)}</span></div>
      <div style="margin-bottom:6px">${moveLabel(fenBefore, uci)}</div>`;
    if (tryAt !== undefined && tryAt !== null) {
      const orig = r.moves[tryAt];
      const better = ["best", "excellent", "good"].includes(res.cls);
      t += better ? `<b class="good">Yes, much better than the game move!</b> ` : `<b class="bad">Not quite.</b> `;
    }
    t += res.why ? linkify(esc(res.why)) : (res.cls === "best" ? "That's the engine's top move." : res.bestUci && res.best !== mv.san ? `Engine prefers ${moveLabel(fenBefore, res.bestUci)}` : "");
    t += `<div class="row" style="margin-top:10px"><button class="btn sm" id="engReply">Engine reply</button>
          <button class="btn sm ghost" id="backGame">Back to game</button></div>`;
    el.innerHTML = t;
    exploring = { fen: board.fen() };
    $("#backGame", root).onclick = () => goto(cur);
    $("#engReply", root).onclick = async () => {
      const a = await api("/api/analyse", { fen: board.fen(), depth: 12, multipv: 1 });
      if (a.lines?.length) { board.play(a.lines[0].uci[0]); setEval(a.lines[0].cp); }
    };
  }

  goto(cur);
}
