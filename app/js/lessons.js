// Lessons: short, beginner-focused courses ranked by YOUR weaknesses, each with a drill.
import { api, esc } from "./util.js";
import { fromMine, fromMagnus, runSession, mgProgress } from "./puzzles.js";

const LESSONS = [
  {
    id: "blunder-check", title: "The blunder check", icon: "\uD83D\uDEE1\uFE0F",
    mine: ["hung-piece", "lost-material", "allowed-fork"], tags: ["defend"], stat: ["Left a piece hanging", "Allowed a tactic", "Walked into a fork"],
    body: `<p>Most games under 1000 are decided by <b>pieces left hanging</b>, not by clever plans.
      Strong players run a 3-second safety check before every move:</p>
      <ol><li><b>Where can my piece be taken?</b> Look at the square you're moving to. Is it attacked by a pawn or a cheaper piece? Is it defended?</li>
      <li><b>What did I stop protecting?</b> The piece you move may have been guarding something.</li>
      <li><b>What can my opponent check or capture next?</b></li></ol>
      <p>Count it like a trade: if a piece is attacked twice and defended once, it's lost.
      Magnus does this check automatically. You'll build the same habit with the drill below.</p>`,
  },
  {
    id: "free-pieces", title: "Take the free stuff", icon: "\uD83C\uDF81",
    mine: ["missed-capture", "missed-tactic"], tags: ["win-material"], stat: ["Missed a free capture", "Missed a tactic"],
    body: `<p>Your opponents blunder too. Before thinking about plans, scan the board for <b>every capture</b> you can make.
      For each one ask: <i>“what can they take back?”</i> If the answer is “nothing” or “something cheaper”, take it!</p>
      <p>Use this order every move: <span class="kbd">Checks</span> \u2192 <span class="kbd">Captures</span> \u2192 <span class="kbd">Threats</span>.</p>`,
  },
  {
    id: "recapture", title: "Always consider taking back", icon: "\u21A9\uFE0F",
    mine: [], tags: ["recapture"], stat: [],
    body: `<p>When your opponent captures one of your pieces, the first move to look at is <b>taking back</b>.
      Beginners often forget to recapture and simply lose the piece. Magnus recaptures in most of these positions. Make it your reflex too.</p>`,
  },
  {
    id: "threats", title: "What does my opponent want?", icon: "\uD83D\uDC40",
    mine: ["ignored-threat"], tags: ["defend"], stat: ["Ignored opponent's threat"],
    body: `<p>After every opponent move, before you think about your own ideas, ask: <b>“why did they play that?”</b>
      Did it attack something? Does it threaten a check, a capture, a fork? If yes, deal with it first:
      move the piece, defend it, or block. In the drill, your opponent has a threat each time. Spot it and stop it.</p>`,
  },
  {
    id: "mate", title: "Checkmate patterns", icon: "\u265A",
    mine: ["missed-mate", "allowed-mate"], tags: ["mate"], stat: ["Missed checkmate", "Allowed checkmate"],
    body: `<p>Look at <b>every check</b>, every move, even ones that look silly. Common beginner mates:</p>
      <ul><li><b>Back-rank mate</b>: the king is stuck behind its own pawns, and a rook or queen checks on the last row.</li>
      <li><b>Queen + helper</b>: the queen checks right next to the king, protected by another piece.</li>
      <li><b>Scholar's mate</b> (Qxf7#): protect f7/f2 early in the game!</li></ul>
      <p>Give your king “luft” (a free square, e.g. h3 or g3) once you've castled.</p>`,
  },
  {
    id: "opening", title: "Opening principles (Magnus-style)", icon: "\uD83D\uDE80",
    mine: [], tags: [], phase: "opening", stat: [],
    body: `<p>You don't need to memorise openings yet. Follow the principles Magnus follows in almost every game:</p>
      <ol><li>Put a pawn in the <b>center</b> (e4/d4 or e5/d5).</li>
      <li><b>Develop knights and bishops</b> before moving the queen.</li>
      <li><b>Castle</b> in the first 10 moves.</li>
      <li>Don't move the same piece twice without a reason.</li></ol>
      <p>In Game Review, the <b>“What Magnus plays here”</b> line shows his real choices from the same position.</p>`,
  },
  {
    id: "endgame", title: "Endgame basics", icon: "\uD83C\uDFC1",
    mine: [], tags: [], phase: "endgame", stat: [],
    body: `<p>When the queens are gone, the rules change:</p>
      <ul><li><b>Activate your king</b>. In the endgame it's a strong piece; bring it to the center.</li>
      <li><b>Push passed pawns</b>: a pawn with no enemy pawns in front of it can become a queen.</li>
      <li><b>Rooks belong behind passed pawns.</b></li></ul>`,
  },
  {
    id: "clock", title: "Using your clock", icon: "\u23F1\uFE0F",
    mine: [], tags: [], stat: [], noDrill: true,
    body: `<p>Rapid games give you time, so use it on the moves that matter:</p>
      <ul><li>Play the first few opening moves quickly, then <b>slow down</b> when pieces start touching.</li>
      <li>Spend extra seconds whenever a capture or check is possible, for you <i>or</i> your opponent.</li>
      <li>Aim to have about half your time left at move 20. Look at “Time spent on mistakes” in Stats.</li></ul>`,
  },
];

function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1));[a[i], a[j]] = [a[j], a[i]]; } return a; }

export async function lessonsView(root, params = {}) {
  const [mineRaw, st] = await Promise.all([api("/api/puzzles/mine"), api("/api/stats")]);
  const mine = mineRaw.map(fromMine);
  const mg = (window.MAGNUS_PUZZLES || []).map(fromMagnus);
  const themes = st.me?.themes || {};
  const mp = mgProgress();

  const drill = L => {
    const a = mine.filter(p => p.tags.some(t => L.mine.includes(t)));
    let b = mg.filter(p => p.level !== "magnus" && (L.tags.length ? p.tags.some(t => L.tags.includes(t)) : true)
      && (!L.phase || p.phase === L.phase));
    if (L.phase) b = b.filter(p => p.level === "beginner" || p.level === "intermediate");
    return shuffle([...shuffle(a).slice(0, 5), ...shuffle(b).slice(0, 10 - Math.min(5, a.length))]);
  };
  const count = L => L.stat.reduce((s, k) => s + (themes[k] || 0), 0);
  const ranked = LESSONS.map(L => ({ ...L, n: count(L) })).sort((a, b) => b.n - a.n);

  if (params.id) {
    const L = ranked.find(x => x.id === params.id);
    root.innerHTML = `<div class="row" style="justify-content:space-between"><h1>${L.icon} ${esc(L.title)}</h1><button class="btn ghost" id="back">\u2190 Lessons</button></div>
      <div class="card lesson" style="max-width:780px">${L.n ? `<p class="pill loss" style="display:inline-block">This happened ${L.n} times in your games</p>` : ""}${L.body}
      ${L.noDrill ? "" : `<button class="btn primary" id="go">Start drill (10 positions)</button>`}</div>`;
    root.querySelector("#back").onclick = () => lessonsView(root);
    const g = root.querySelector("#go");
    if (g) g.onclick = () => runSession(root, drill(L), { title: `Drill: ${L.title}`, onExit: () => lessonsView(root, { id: L.id }) });
    return;
  }
  root.innerHTML = `<h1>Lessons</h1><p class="muted">Ordered by what costs you the most games. Read the idea (1 minute), then drill it on real positions from your games and Magnus's.</p>
    <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(280px,1fr))">
    ${ranked.map((L, i) => `<div class="card deck ${i === 0 && L.n ? "hl" : ""}" data-id="${L.id}">
      <div style="font-size:28px">${L.icon}</div><h3>${esc(L.title)}</h3>
      <div class="muted small">${L.n ? `<b style="color:#f08080">${L.n}\u00D7 in your games</b>` : "Core skill"}</div></div>`).join("")}
    </div>`;
  root.querySelectorAll(".deck").forEach(c => c.onclick = () => lessonsView(root, { id: c.dataset.id }));
}
