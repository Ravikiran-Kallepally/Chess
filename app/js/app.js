import { api, esc, toast, resultPill, timeAgo, clsBadge, $, $$ } from "./util.js";
import { gamesView, reviewView } from "./review.js";
import { puzzlesView, isDue, fromMine, fromMagnus } from "./puzzles.js";
import { playView } from "./play.js";
import { statsView } from "./statsview.js";
import { lessonsView } from "./lessons.js";

const view = $("#view");
let current = "home";

async function go(name, params = {}) {
  current = name;
  const hash = name === "review" && params.uuid ? `#review/${params.uuid}` : params.deck || params.list || params.data ? null : `#${name}`;
  if (hash && location.hash !== hash) history.replaceState(null, "", hash);
  const navName = name === "review" ? "games" : name;
  $$("#nav a").forEach(a => a.classList.toggle("active", a.dataset.view === navName));
  view.innerHTML = `<div class="empty">Loading\u2026</div>`;
  window.scrollTo(0, 0);
  try {
    if (name === "home") await homeView(view);
    else if (name === "games") await gamesView(view, go);
    else if (name === "review") await reviewView(view, params, go);
    else if (name === "puzzles") await puzzlesView(view, params);
    else if (name === "play") await playView(view, go);
    else if (name === "lessons") await lessonsView(view, params);
    else if (name === "stats") await statsView(view);
  } catch (e) {
    console.error(e);
    view.innerHTML = `<div class="card empty"><h2>Something went wrong</h2><p>${esc(e.message)}</p><p class="muted">Is <span class="kbd">python coach.py</span> running?</p></div>`;
  }
}
window.coachGo = go;
$$("#nav a").forEach(a => a.onclick = () => go(a.dataset.view));

/* ---------------- sync ---------------- */
let wasSyncing = false;
async function pollState() {
  try {
    const s = await api("/api/state");
    const el = $("#syncStatus"), btn = $("#syncBtn");
    if (s.syncing) {
      btn.disabled = true;
      el.textContent = s.phase === "downloading" ? "Downloading games\u2026" : `Analysing ${s.done}/${s.total}\u2026`;
    } else {
      btn.disabled = false;
      el.textContent = s.last_sync ? `${STATIC ? "Updated" : "Synced"} ${timeAgo(s.last_sync)}` : `${s.reviewed} games`;
      if (wasSyncing) {
        toast(s.error ? "Sync failed: " + s.error : s.new_games ? `${s.new_games} new game${s.new_games > 1 ? "s" : ""} analysed. Let's review!` : "You're up to date.");
        if (current === "home" || current === "games") go(current);
      }
    }
    wasSyncing = s.syncing;
    return s;
  } catch { $("#syncStatus").textContent = "Server offline"; }
}
const STATIC = !!window.STATIC_MODE;
async function sync() {
  if (STATIC) return location.reload(); // online: GitHub Actions refreshes the data every 30 min
  await api("/api/sync", {}); wasSyncing = true; pollState();
}
$("#syncBtn").onclick = sync;
if (STATIC) {
  $("#syncBtn").textContent = "Refresh";
  $("#syncBtn").title = "New chess.com games are analysed automatically about every 30 minutes";
} else setInterval(pollState, 2000);

/* ---------------- home ---------------- */
async function homeView(root) {
  const [st, games, puzzles, stats] = await Promise.all([api("/api/state"), api("/api/games"), api("/api/puzzles/mine"), api("/api/stats")]);
  const due = puzzles.map(fromMine).filter(isDue);
  const g = games[0];
  const rating = g?.my_rating;
  let latest = `<div class="card empty"><h2>Welcome, ${esc(st.user)}!</h2><p>Press <b>Sync games</b> to pull your chess.com games.</p></div>`;
  if (g) {
    const s = g.stats[g.color];
    const bad = ["blunder", "miss", "mistake"].filter(k => s.counts[k]).map(k => `${s.counts[k]} ${clsBadge(k)}`).join(" ");
    latest = `<div class="card hl">
      <div class="muted small">Your latest game · ${timeAgo(g.end_time)} · ${g.time_class}</div>
      <h2 style="margin:6px 0">vs ${esc(g.opp)} <span class="muted">(${g.opp_rating})</span> ${resultPill(g.result)}</h2>
      <div class="row small" style="margin-bottom:12px">Accuracy <b>${s.accuracy ?? "-"}</b> · ${bad || "No big mistakes!"}</div>
      <div class="muted small" style="margin-bottom:12px">${esc(g.opening)} · ${esc(g.termination || "")}</div>
      <div class="row"><button class="btn primary" id="rv">Review game</button>
        ${g.n_puzzles ? `<button class="btn" id="rt">\u21BB Retry my ${g.n_puzzles} mistakes</button>` : ""}</div></div>`;
  }
  root.innerHTML = `
  <div class="row" style="justify-content:space-between;align-items:flex-end;margin-bottom:16px">
    <div><h1 style="margin:0">Hi ${esc(st.user)} \uD83D\uDC4B</h1><div class="muted">${rating ? `Rating ${rating} · ` : ""}${st.reviewed} games analysed · ${st.puzzles} personal puzzles</div></div>
  </div>
  <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr))">
    ${latest}
    <div class="card deck" id="due"><div class="muted small">Today's practice</div><div class="big">${Math.min(15, due.length)}</div>
      <h3>positions from your own mistakes</h3><div class="muted small">${due.length} due in total. Missed ones come back until they stick.</div>
      <button class="btn primary" style="margin-top:12px">Start practice</button></div>
    <div class="card deck" id="mg"><div class="muted small">Think like Magnus</div><div class="big">10</div>
      <h3>Beginner puzzles from Magnus's games</h3><div class="muted small">One clear winning move each time.</div>
      <button class="btn" style="margin-top:12px">Train</button></div>
  </div>
  ${stats.advice?.length ? `<h2 style="margin-top:26px">Your coach says</h2>
    <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(260px,1fr))">
    ${stats.advice.map((a, i) => `<div class="card"><h3>${i + 1}. ${esc(a.title)}</h3><div class="small" style="line-height:1.5">${esc(a.text)}</div></div>`).join("")}</div>` : ""}
  <h2 style="margin-top:26px">Recent games</h2>
  <div class="card" style="padding:6px 10px"><table class="t"><tbody>
  ${games.slice(0, 8).map((x, i) => `<tr class="click" data-i="${i}"><td class="muted">${timeAgo(x.end_time)}</td><td>${esc(x.opp)} <span class="muted">(${x.opp_rating})</span></td>
    <td>${resultPill(x.result)}</td><td>Accuracy ${x.stats[x.color].accuracy ?? "-"}</td><td>${x.my_blunders} blunders</td></tr>`).join("")}
  </tbody></table><div style="padding:8px"><a id="all">All games \u2192</a></div></div>`;
  if (g) {
    $("#rv", root).onclick = () => go("review", { uuid: g.uuid });
    if ($("#rt", root)) $("#rt", root).onclick = () => go("puzzles", { deck: "game", uuid: g.uuid, onExit: () => go("home") });
  }
  $("#due", root).onclick = () => go("puzzles", { deck: "due", onExit: () => go("home") });
  $("#mg", root).onclick = () => {
    const mg = (window.MAGNUS_PUZZLES || []).filter(p => p.level === "beginner");
    go("puzzles", { list: mg.sort(() => Math.random() - .5).slice(0, 10).map(fromMagnus), title: "Think like Magnus", onExit: () => go("home") });
  };
  $$("tr.click", root).forEach(tr => tr.onclick = () => go("review", { uuid: games[+tr.dataset.i].uuid }));
  $("#all", root).onclick = () => go("games");
}

/* ---------------- boot ---------------- */
(async () => {
  const s = await pollState();
  const [v, arg] = location.hash.slice(1).split("/");
  if (v === "review" && arg) go("review", { uuid: arg });
  else go(["games", "puzzles", "play", "lessons", "stats"].includes(v) ? v : "home");
  // auto-sync on open, then every 10 minutes while the app is open
  if (STATIC) return;
  if (s && !s.syncing) sync();
  setInterval(() => { if (!wasSyncing) sync(); }, 10 * 60 * 1000);
})();
