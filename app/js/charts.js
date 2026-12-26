// Small SVG chart helpers. Thin marks, 4px rounded data-ends, hover tooltips, recessive grid.
import { esc } from "./util.js";

const tip = () => document.getElementById("tip");
export function bindTips(root) {
  root.querySelectorAll("[data-tip]").forEach(n => {
    n.addEventListener("pointerenter", () => { tip().innerHTML = n.dataset.tip; tip().hidden = false; });
    n.addEventListener("pointermove", e => { tip().style.left = e.clientX + 14 + "px"; tip().style.top = e.clientY + 14 + "px"; });
    n.addEventListener("pointerleave", () => tip().hidden = true);
  });
}

function niceMax(v) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/** Horizontal grouped bars. series: [{name, color, values[]}] aligned to categories. */
export function hbars(el, categories, series, { fmt = v => v, unit = "" } = {}) {
  const rowH = 14 * series.length + 4 * (series.length - 1) + 22;
  const W = 560, L = 190, R = 60, H = categories.length * rowH + 24;
  const max = niceMax(Math.max(...series.flatMap(s => s.values.map(v => v ?? 0))));
  const x = v => L + (W - L - R) * (v / max);
  let g = "";
  const nt = Number.isInteger(Math.round(max / 5 * 1000) / 100) ? 5 : 4; // round tick values
  for (let t = 0; t <= nt; t++) {
    const v = max * t / nt, xx = x(v);
    g += `<line x1="${xx}" x2="${xx}" y1="0" y2="${H - 20}" stroke="var(--grid)" stroke-width="1"/>`;
    g += `<text x="${xx}" y="${H - 4}" text-anchor="middle">${fmt(+v.toFixed(2))}</text>`;
  }
  categories.forEach((c, i) => {
    const y0 = i * rowH + 8;
    g += `<text x="${L - 10}" y="${y0 + rowH / 2 - 4}" text-anchor="end" class="lbl">${esc(c)}</text>`;
    series.forEach((s, j) => {
      const v = s.values[i] ?? 0, y = y0 + j * 18, w = Math.max(0, x(v) - L);
      const r = Math.min(4, w / 2);
      // bar anchored at baseline; only the data end is rounded
      g += `<path d="M${L},${y} h${w - r} a${r},${r} 0 0 1 ${r},${r} v${14 - 2 * r} a${r},${r} 0 0 1 -${r},${r} h-${w - r} z" fill="${s.color}"
             data-tip="<b>${esc(s.name)}</b> · ${esc(c)}: ${fmt(v)}${unit}"/>`;
      g += `<rect x="${L}" y="${y - 2}" width="${W - L}" height="18" fill="transparent" data-tip="<b>${esc(s.name)}</b> · ${esc(c)}: ${fmt(v)}${unit}"/>`;
      g += `<text x="${L + w + 6}" y="${y + 11}" class="lbl">${fmt(v)}${unit}</text>`;
    });
  });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img">${g}</svg>`;
  bindTips(el);
}

/** Eval graph for a game. evals: white-pov win% per ply (0..100). marks: [{i, color}] */
export function evalGraph(el, wp, { marks = [], cur = -1, onPick, labels = [], height = 110 } = {}) {
  const W = 600, H = 110, n = Math.max(1, wp.length - 1);
  const x = i => (i / n) * W, y = v => H - (v / 100) * H;
  const pts = wp.map((v, i) => `${x(i)},${y(v)}`).join(" ");
  let g = `<rect width="${W}" height="${H}" fill="#2a2a2a"/>`;
  g += `<polygon points="0,${H} ${pts} ${W},${H}" fill="#e9e9e9"/>`;
  g += `<line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="#777" stroke-dasharray="3 3"/>`;
  marks.forEach(m => g += `<circle cx="${x(m.i)}" cy="${y(wp[m.i])}" r="5" fill="${m.color}" stroke="#191919" stroke-width="2"/>`);
  if (cur >= 0) g += `<line x1="${x(cur)}" x2="${x(cur)}" y1="0" y2="${H}" stroke="var(--accent)" stroke-width="2"/>`;
  // hit targets per ply
  const bw = W / (n + 1);
  wp.forEach((v, i) => g += `<rect x="${x(i) - bw / 2}" y="0" width="${bw}" height="${H}" fill="transparent" data-i="${i}" data-tip="${esc(labels[i] || "")}"/>`);
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="none" style="border-radius:8px;display:block;cursor:pointer;height:${height}px">${g}</svg>`;
  bindTips(el);
  if (onPick) el.querySelectorAll("rect[data-i]").forEach(r => r.addEventListener("click", () => onPick(+r.dataset.i)));
}

/** Simple line chart: points [{x: Date|number, y, label}] */
export function lineChart(el, points, { color = "var(--series-me)", yLabel = "" } = {}) {
  if (points.length < 2) { el.innerHTML = `<div class="muted small">Not enough games yet.</div>`; return; }
  const W = 560, H = 200, L = 44, B = 24, T = 10, R = 10;
  const xs = points.map(p => +p.x), ys = points.map(p => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  let y0 = Math.min(...ys), y1 = Math.max(...ys);
  const pad = Math.max(10, (y1 - y0) * 0.15); y0 = Math.floor((y0 - pad) / 10) * 10; y1 = Math.ceil((y1 + pad) / 10) * 10;
  const X = v => L + (W - L - R) * ((v - x0) / (x1 - x0 || 1)), Y = v => T + (H - T - B) * (1 - (v - y0) / (y1 - y0 || 1));
  let g = "";
  for (let t = 0; t <= 4; t++) {
    const v = y0 + (y1 - y0) * t / 4;
    g += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--grid)"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${Math.round(v)}</text>`;
  }
  const fmtD = v => new Date(v).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  g += `<text x="${L}" y="${H - 6}">${fmtD(x0)}</text><text x="${W - R}" y="${H - 6}" text-anchor="end">${fmtD(x1)}</text>`;
  g += `<polyline points="${points.map(p => `${X(+p.x)},${Y(p.y)}`).join(" ")}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>`;
  const last = points[points.length - 1];
  g += `<circle cx="${X(+last.x)}" cy="${Y(last.y)}" r="4" fill="${color}" stroke="var(--surface-1)" stroke-width="2"/>`;
  g += `<text x="${X(+last.x) - 6}" y="${Y(last.y) - 10}" text-anchor="end" class="lbl">${last.y}</text>`;
  const bw = (W - L - R) / points.length;
  points.forEach(p => g += `<rect x="${X(+p.x) - bw / 2}" y="${T}" width="${bw}" height="${H - T - B}" fill="transparent" data-tip="${esc(p.label || "")}: <b>${p.y}</b>"/>`);
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(yLabel)}">${g}</svg>`;
  bindTips(el);
}
