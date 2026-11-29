// Small, dependency-free charts. Every chart lives in a fixed viewBox and all
// its text is laid out inside it (the browser tests check this).

import { el, svg, clear, pct } from './dom.js';

export const MODEL_LABELS = {
  leak: 'A leak behind the wall',
  rising: 'Rising damp from the floor',
  condensation: 'Condensation on a cold surface',
  dry: 'Nothing wrong (normal readings)',
};

export function modelBars(host, probs) {
  clear(host);
  const keys = ['leak', 'rising', 'condensation', 'dry'];
  const best = probs.indexOf(Math.max(...probs));
  const list = el('ul', { class: 'model-bars' });
  keys.forEach((k, i) => {
    const bar = el('span', { class: 'bar-fill' });
    bar.style.width = `${Math.max(0.5, probs[i] * 100).toFixed(1)}%`;
    list.append(el('li', { class: `model model-${k}${i === best ? ' is-best' : ''}` },
      el('span', { class: 'model-name', text: MODEL_LABELS[k] }),
      el('span', { class: 'bar' }, bar),
      el('span', { class: 'model-p mono', text: pct(probs[i]) })));
  });
  host.append(list);
}

/** Vertical bars with a label under each. */
export function columns(host, { labels, values, title, mark = -1, unit = '' }) {
  clear(host);
  const W = 340;
  const H = 150;
  const pad = { l: 8, r: 8, t: 22, b: 26 };
  const n = values.length;
  const bw = (W - pad.l - pad.r) / n;
  const max = Math.max(...values, 1e-12);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': title });
  root.append(svg('text', { x: pad.l, y: 14, class: 'chart-title', text: title }));
  values.forEach((v, i) => {
    const h = (H - pad.t - pad.b) * (v / max);
    const x = pad.l + i * bw;
    root.append(svg('rect', { x: (x + bw * 0.14).toFixed(1), y: (H - pad.b - h).toFixed(1), width: (bw * 0.72).toFixed(1), height: Math.max(0.5, h).toFixed(1), class: i === mark ? 'col is-mark' : 'col' }));
    root.append(svg('text', { x: (x + bw / 2).toFixed(1), y: H - pad.b + 14, 'text-anchor': 'middle', class: 'col-label', text: `${labels[i]}${unit}` }));
  });
  root.append(svg('line', { x1: pad.l, x2: W - pad.r, y1: H - pad.b, y2: H - pad.b, class: 'baseline' }));
  host.append(root);
  return root;
}
