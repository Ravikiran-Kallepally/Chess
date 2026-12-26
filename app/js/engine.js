// Stockfish (WASM, single-threaded lite build) running in a Web Worker.
// Reusable for v1.1 (any user's games analysed in their own browser).
const MATE = 10000;
let worker = null, ready = null, chain = Promise.resolve();

function boot() {
  if (ready) return ready;
  const base = new URL("../vendor/stockfish/sf.js", import.meta.url);
  worker = new Worker(base);
  ready = new Promise(res => {
    const h = e => { if (String(e.data).startsWith("uciok")) { worker.removeEventListener("message", h); res(); } };
    worker.addEventListener("message", h);
    worker.postMessage("uci");
  }).then(() => send("setoption name Hash value 32")).then(() => isReady());
  return ready;
}
function send(cmd) { worker.postMessage(cmd); }
function isReady() {
  return new Promise(res => {
    const h = e => { if (e.data === "readyok") { worker.removeEventListener("message", h); res(); } };
    worker.addEventListener("message", h);
    send("isready");
  });
}

/**
 * Analyse a position. Returns lines sorted best-first:
 *   [{ pv: [uci...], cp: score for the side to move (mate = +-(10000 - moves)) }]
 */
export function analyse(fen, { depth = 12, multipv = 1, searchmoves = null } = {}) {
  const job = chain.then(() => boot()).then(() => new Promise(res => {
    const lines = {};
    const h = e => {
      const s = String(e.data);
      if (s.startsWith("info") && s.includes(" pv ")) {
        const k = +(s.match(/ multipv (\d+)/)?.[1] || 1);
        const cpM = s.match(/ score cp (-?\d+)/), mtM = s.match(/ score mate (-?\d+)/);
        let cp = cpM ? +cpM[1] : 0;
        if (mtM) { const m = +mtM[1]; cp = m > 0 ? MATE - m : -MATE - m; if (m === 0) cp = -MATE; }
        if (s.includes(" lowerbound") || s.includes(" upperbound")) return;
        lines[k] = { pv: s.split(" pv ")[1].trim().split(/\s+/), cp, depth: +(s.match(/ depth (\d+)/)?.[1] || 0) };
      } else if (s.startsWith("bestmove")) {
        worker.removeEventListener("message", h);
        const out = Object.keys(lines).sort((a, b) => a - b).map(k => lines[k]);
        if (!out.length) {
          const bm = s.split(" ")[1];
          if (bm && bm !== "(none)") out.push({ pv: [bm], cp: 0, depth: 0 });
        }
        out.sort((a, b) => b.cp - a.cp);
        res(out);
      }
    };
    worker.addEventListener("message", h);
    send(`setoption name MultiPV value ${multipv}`);
    send(`position fen ${fen}`);
    send(`go depth ${depth}${searchmoves ? " searchmoves " + searchmoves.join(" ") : ""}`);
  }));
  chain = job.catch(() => { });
  return job;
}

export function engineReady() { return boot(); }
export { MATE };
