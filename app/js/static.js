// Static mode (GitHub Pages): answers the same /api/* calls as coach.py using
// pre-exported JSON files, localStorage and Stockfish WASM in the browser.
import { explainMove, analyseLines, botMove, reviewPgn, loadBook, bookLookup, BOT_ELO } from "./coachlogic.js";

const BOX_DAYS = [0, 1, 3, 7, 16, 35];
const SRS = "srsProgress";
const cache = {};
const getJSON = async f => cache[f] || (cache[f] = await (await fetch(`api/${f}?v=${window.STATIC_INFO?.version || ""}`)).json());
const progress = () => { try { return JSON.parse(localStorage.getItem(SRS)) || {}; } catch { return {}; } };

export async function staticApi(path, body) {
  const info = window.STATIC_INFO || {};
  if (body === undefined) {
    if (path === "/api/state") {
      const s = await getJSON("state.json");
      return { ...s, syncing: false, phase: "idle", last_sync: info.updated, static: true, bot_elo: BOT_ELO };
    }
    if (path === "/api/games") return getJSON("games.json");
    if (path.startsWith("/api/review/")) return getJSON(`review/${path.split("/").pop()}.json`);
    if (path === "/api/stats") return getJSON("stats.json");
    if (path === "/api/progress") return progress();
    if (path === "/api/puzzles/mine") {
      const p = progress();
      return (await getJSON("puzzles_mine.json")).map(x => ({ ...x, progress: p[x.id] || null }));
    }
  } else {
    if (path === "/api/sync") return { ok: true, static: true };
    if (path === "/api/progress") {
      const p = progress(), now = Date.now() / 1000;
      const e = p[body.id] || { box: 0, seen: 0, right: 0 };
      e.seen++;
      if (body.correct) { e.right++; e.box = Math.min(BOX_DAYS.length - 1, e.box + 1); e.due = now + BOX_DAYS[e.box] * 86400; }
      else { e.box = 0; e.due = now + 600; }
      e.last = now; p[body.id] = e;
      localStorage.setItem(SRS, JSON.stringify(p));
      return e;
    }
    if (path === "/api/book") { await loadBook("api/book.json"); return bookLookup(body.fen); }
    if (path === "/api/analyse") return analyseLines(body.fen, Math.min(14, body.depth || 12), body.multipv || 3);
    if (path === "/api/explain") return explainMove(body.fen, body.uci);
    if (path === "/api/bot") { await loadBook("api/book.json"); return botMove(body.fen, +body.level || 2, body.book !== false); }
    if (path === "/api/review_pgn") {
      const st = await getJSON("state.json");
      return reviewPgn(body.pgn, body.color, st.user, (d, t) => {
        const el = document.getElementById("syncStatus"); if (el) el.textContent = d < t ? `Analysing ${d}/${t}\u2026` : "";
      });
    }
  }
  throw new Error("Not available in the online version: " + path);
}
