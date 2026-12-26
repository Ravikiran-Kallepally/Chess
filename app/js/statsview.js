import { hbars, lineChart } from "./charts.js";
import { api, esc } from "./util.js";

const ME = "var(--series-me)", MG = "var(--series-magnus)";
const legend = `<div class="legend"><span><i style="background:${ME}"></i>You</span><span><i style="background:${MG}"></i>Magnus (150-game sample)</span></div>`;

export async function statsView(root) {
  const s = await api("/api/stats");
  const me = s.me, mg = s.magnus;
  if (!me) { root.innerHTML = `<div class="card empty"><h2>No stats yet</h2><p>Sync your games first.</p></div>`; return; }
  const r = me.results, tot = me.games;
  const pct = k => Math.round(100 * (r[k] || 0) / tot);
  const lastRating = me.rating.length ? me.rating[me.rating.length - 1][1] : "-";
  root.innerHTML = `
  <h1>Advanced Stats</h1>
  <p class="muted">Based on ${tot} of your analysed games${mg ? ` and ${mg.games} of Magnus's blitz/rapid games, analysed the same way` : ""}.</p>
  <div class="tiles">
    <div class="card tile"><div class="l">Games analysed</div><div class="v">${tot}</div><div class="l">${r.win || 0}W · ${r.draw || 0}D · ${r.loss || 0}L</div></div>
    <div class="card tile"><div class="l">Win rate</div><div class="v">${pct("win")}%</div><div class="l">Magnus: ${mg ? Math.round(100 * (mg.results.win || 0) / mg.games) + "%" : "-"}</div></div>
    <div class="card tile"><div class="l">Average accuracy</div><div class="v">${me.accuracy ?? "-"}</div><div class="l">Magnus: ${mg?.accuracy ?? "-"}</div></div>
    <div class="card tile"><div class="l">Blunders per 100 moves</div><div class="v">${me.per100.blunder}</div><div class="l">Magnus: ${mg?.per100.blunder ?? "-"}</div></div>
    <div class="card tile"><div class="l">Current rating</div><div class="v">${lastRating}</div><div class="l">latest game</div></div>
  </div>

  ${s.advice.length ? `<h2 style="margin-top:24px">Your coach's top priorities</h2>
  <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(260px,1fr))">
    ${s.advice.map((a, i) => `<div class="card ${i === 0 ? "hl" : ""}"><h3>${i + 1}. ${esc(a.title)}</h3><div class="small" style="line-height:1.5">${esc(a.text)}</div></div>`).join("")}
  </div>` : ""}

  <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(460px,1fr));margin-top:20px">
    <div class="card chart"><h3>Errors per 100 moves</h3>${legend}<div id="c1"></div></div>
    <div class="card chart"><h3>Your most common mistakes</h3><div class="muted small">Mistakes, misses and blunders, by cause</div><div id="c2"></div></div>
    <div class="card chart"><h3>When do you make mistakes?</h3>${legend}<div class="muted small">Share of mistakes by move number</div><div id="c3"></div></div>
    <div class="card chart"><h3>How your games end</h3><div id="c4"></div></div>
    <div class="card chart"><h3>Rating over time</h3><div id="c5"></div></div>
    <div class="card"><h3>Habits: you vs Magnus</h3><table class="t" id="habits"></table></div>
  </div>`;

  const per = ["blunder", "mistake", "miss", "inaccuracy"];
  hbars(root.querySelector("#c1"), ["Blunders", "Mistakes", "Misses", "Inaccuracies"], [
    { name: "You", color: ME, values: per.map(k => me.per100[k]) },
    ...(mg ? [{ name: "Magnus", color: MG, values: per.map(k => mg.per100[k]) }] : []),
  ], { fmt: v => (+v).toFixed(1) });

  const th = Object.entries(me.themes).slice(0, 7);
  hbars(root.querySelector("#c2"), th.map(t => t[0]), [{ name: "You", color: ME, values: th.map(t => t[1]) }], { fmt: v => Math.round(v) });

  const ph = ["1-10", "11-20", "21-30", "31+"];
  const share = p => { const t = ph.reduce((a, k) => a + (p.phase[k] || 0), 0) || 1; return ph.map(k => Math.round(100 * (p.phase[k] || 0) / t)); };
  hbars(root.querySelector("#c3"), ph.map(k => "Moves " + k), [
    { name: "You", color: ME, values: share(me) }, ...(mg ? [{ name: "Magnus", color: MG, values: share(mg) }] : []),
  ], { fmt: v => Math.round(v), unit: "%" });

  const ends = ["checkmate", "resigned", "time", "abandoned"];
  hbars(root.querySelector("#c4"), ["Won by checkmate", "Won: opponent resigned", "Won on time", "Lost by checkmate", "Lost by resigning", "Lost on time"], [
    { name: "You", color: ME, values: [me.won_by.checkmate || 0, me.won_by.resigned || 0, me.won_by.time || 0, me.lost_by.checkmate || 0, me.lost_by.resigned || 0, me.lost_by.time || 0] },
  ], { fmt: v => Math.round(v) });

  const pts = me.rating.filter(x => x[0]).map(([t, y, tc]) => ({ x: t * 1000, y, label: `${new Date(t * 1000).toLocaleDateString()} · ${tc}` }));
  const main = Object.entries(pts.reduce((a, p) => (a[p.label.split(" · ")[1]] = (a[p.label.split(" · ")[1]] || 0) + 1, a), {})).sort((a, b) => b[1] - a[1])[0];
  lineChart(root.querySelector("#c5"), main ? pts.filter(p => p.label.endsWith(main[0])) : pts, { yLabel: "Rating" });
  if (main) root.querySelector("#c5").insertAdjacentHTML("afterbegin", `<div class="muted small">${main[0]} rating</div>`);

  const fm = o => Object.entries(o || {}).slice(0, 3).map(([k, v]) => `${esc(k)} <span class="muted">(${v})</span>`).join(", ") || "-";
  const rows = [
    ["Castled during the game", me.castled_pct + "%", mg ? mg.castled_pct + "%" : "-"],
    ["Average castling move", me.castle_move ?? "-", mg?.castle_move ?? "-"],
    ["Queen moved in first 5 moves", me.early_queen_pct + "%", mg ? mg.early_queen_pct + "%" : "-"],
    ["Average game length (moves)", me.avg_length, mg?.avg_length ?? "-"],
    ["Moves played in under 2 seconds", me.fast_pct + "%", mg ? mg.fast_pct + "%" : "-"],
    ["Time spent on mistakes / other moves", `${me.spent_on_bad ?? "-"}s / ${me.spent_on_ok ?? "-"}s`, mg ? `${mg.spent_on_bad ?? "-"}s / ${mg.spent_on_ok ?? "-"}s` : "-"],
    ["First move as White", fm(me.first_move_white), fm(mg?.first_move_white)],
    ["Reply to 1.e4 as Black", fm(me.reply_e4), fm(mg?.reply_e4)],
    ["Reply to 1.d4 as Black", fm(me.reply_d4), fm(mg?.reply_d4)],
  ];
  root.querySelector("#habits").innerHTML = `<thead><tr><th></th><th>You</th><th>Magnus</th></tr></thead><tbody>` +
    rows.map(r => `<tr><td>${r[0]}</td><td><b>${r[1]}</b></td><td>${r[2]}</td></tr>`).join("") + `</tbody>`;
}
