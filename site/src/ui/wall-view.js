// The wall, flat on screen: readings, the window and pipe, and one of three
// result layers (where the leak is, the fitted damp, where to measure next).

import { svg, clear } from './dom.js';
import { beliefRgb, dampRgb, dampness, hex } from './colour.js';

const PAD = { l: 40, r: 12, t: 14, b: 30 };

export function createWallView(host, { interactive = false, onPick, onSelect, label = 'Wall' } = {}) {
  const root = svg('svg', { class: 'wall-svg', role: interactive ? 'application' : 'img', 'aria-label': label });
  host.append(root);
  let geom = null;

  if (interactive) {
    root.addEventListener('click', (ev) => {
      if (!geom) return;
      const pin = ev.target.closest?.('[data-reading]');
      if (pin) { onSelect?.(Number(pin.getAttribute('data-reading'))); return; }
      const pt = root.createSVGPoint();
      pt.x = ev.clientX; pt.y = ev.clientY;
      const ctm = root.getScreenCTM();
      if (!ctm) return;
      const p = pt.matrixTransform(ctm.inverse());
      const x = (p.x - PAD.l) / geom.s;
      const y = geom.h - (p.y - PAD.t) / geom.s;
      if (x < 0 || y < 0 || x > geom.w || y > geom.h) return;
      onPick?.(Math.round(x * 100) / 100, Math.round(y * 100) / 100);
    });
  }

  function render(scn, result = null, layer = 'belief', selected = -1) {
    clear(root);
    const { width: w, height: h } = scn.wall;
    const s = Math.min(600 / w, 380 / h);
    geom = { w, h, s };
    const vw = PAD.l + w * s + PAD.r;
    const vh = PAD.t + h * s + PAD.b;
    root.setAttribute('viewBox', `0 0 ${vw.toFixed(1)} ${vh.toFixed(1)}`);
    const X = (x) => PAD.l + x * s;
    const Y = (y) => PAD.t + (h - y) * s;
    const labels = [];

    root.append(svg('rect', { x: X(0), y: Y(h), width: w * s, height: h * s, class: 'wall-face' }));

    if (result && layer !== 'none') drawLayer(root, scn, result, layer, X, Y, s);

    // Cold edges, window and pipe.
    const cold = [];
    if (scn.wall.external) cold.push([0, h, w, h], [0, 0, w, 0]);
    if (scn.wall.coldLeft) cold.push([0, 0, 0, h]);
    if (scn.wall.coldRight) cold.push([w, 0, w, h]);
    for (const [x0, y0, x1, y1] of cold) root.append(svg('line', { x1: X(x0), y1: Y(y0), x2: X(x1), y2: Y(y1), class: 'cold-edge' }));
    const win = scn.wall.window;
    if (win) root.append(svg('rect', { x: X(win.x0), y: Y(win.y1), width: (win.x1 - win.x0) * s, height: (win.y1 - win.y0) * s, class: 'window' }));
    const pipe = scn.wall.pipe;
    if (pipe) root.append(svg('line', { x1: X(pipe.x0), y1: Y(pipe.y0), x2: X(pipe.x1), y2: Y(pipe.y1), class: 'pipe' }));

    root.append(svg('rect', { x: X(0), y: Y(h), width: w * s, height: h * s, class: 'wall-edge' }));
    drawAxes(root, w, h, s, X, Y);

    if (result && result.modelProb[0] > 0.05 && layer !== 'none') {
      const hl = result.hole;
      root.append(svg('rect', { x: X(hl.x0), y: Y(hl.y1), width: (hl.x1 - hl.x0) * s, height: (hl.y1 - hl.y0) * s, class: 'hole' }));
      labels.push({ x: X(hl.x0) + 3, y: Y(hl.y1) - 4, text: 'open here', cls: 'hole-label', anchor: 'start', priority: 2 });
    }
    if (result) {
      const nx = X(result.next.x);
      const ny = Y(result.next.y);
      root.append(svg('circle', { cx: nx, cy: ny, r: 9, class: 'next-ring' }));
      root.append(svg('path', { d: `M${nx - 13} ${ny}h7M${nx + 6} ${ny}h7M${nx} ${ny - 13}v7M${nx} ${ny + 6}v7`, class: 'next-cross' }));
      labels.push({ x: nx + 12, y: ny + 16, text: 'measure next', cls: 'next-label', anchor: 'start', priority: 2 });
    }

    scn.readings.forEach((r, k) => {
      const cx = X(r.x);
      const cy = Y(r.y);
      const g = svg('g', { class: `pin${k === selected ? ' is-selected' : ''}`, 'data-reading': k });
      g.append(svg('title', { text: `Reading ${k + 1}: ${r.value} at ${r.x} m across, ${r.y} m up, day ${r.day}` }));
      g.append(svg('circle', { cx, cy, r: 5.5, fill: hex(dampRgb(dampness(r.value))) }));
      root.append(g);
      labels.push({ x: cx + 7, y: cy - 6, text: String(Math.round(r.value)), cls: 'pin-label', anchor: 'start', priority: 1 });
    });

    placeLabels(root, labels, vw, vh);
  }

  return { render, element: root };
}

function drawLayer(root, scn, res, layer, X, Y, s) {
  const { nx, ny } = res;
  const hx = scn.wall.width / nx;
  const hy = scn.wall.height / ny;
  let values;
  let colour;
  if (layer === 'belief') {
    const max = Math.max(...res.leakMap, 1e-12);
    values = res.leakMap.map((v) => Math.sqrt(v / max));
    colour = beliefRgb;
  } else if (layer === 'damp') {
    values = res.fitField.map((v) => dampness(v, res.dryLevel - 1));
    colour = dampRgb;
  } else {
    const max = Math.max(...res.nextGain, 1e-12);
    values = res.nextGain.map((v) => v / max);
    colour = beliefRgb;
  }
  const g = svg('g', { class: 'layer' });
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const u = j * nx + i;
      if (!res.mask[u]) continue;
      const v = values[u];
      if (v < 0.02) continue;
      g.append(svg('rect', {
        x: (X(i * hx)).toFixed(2), y: (Y((j + 1) * hy)).toFixed(2),
        width: (hx * s + 0.6).toFixed(2), height: (hy * s + 0.6).toFixed(2),
        fill: hex(colour(v)), 'fill-opacity': (0.25 + 0.75 * v).toFixed(2),
      }));
    }
  }
  root.append(g);
}

function niceStep(len, px) {
  const target = len / Math.max(1, Math.floor(px / 56));
  for (const st of [0.1, 0.2, 0.25, 0.5, 1, 2]) if (st >= target) return st;
  return 2;
}

function drawAxes(root, w, h, s, X, Y) {
  const g = svg('g', { class: 'axis' });
  const sx = niceStep(w, w * s);
  for (let x = 0; x <= w + 1e-9; x += sx) {
    g.append(svg('line', { x1: X(x), y1: Y(0), x2: X(x), y2: Y(0) + 4 }));
    g.append(svg('text', { x: X(x), y: Y(0) + 16, 'text-anchor': 'middle', text: fmtTick(x) }));
  }
  const sy = niceStep(h, h * s * 1.4);
  for (let y = 0; y <= h + 1e-9; y += sy) {
    g.append(svg('line', { x1: X(0) - 4, y1: Y(y), x2: X(0), y2: Y(y) }));
    g.append(svg('text', { x: X(0) - 7, y: Y(y) + 4, 'text-anchor': 'end', text: fmtTick(y) }));
  }
  root.append(g);
}

const fmtTick = (v) => (Math.abs(v - Math.round(v)) < 1e-9 ? `${Math.round(v)} m` : `${(Math.round(v * 100) / 100)}`);

// Greedy label placement: important labels first; a label that would touch
// one already placed is tried at three other spots, then dropped (its pin
// keeps a tooltip). Labels are kept inside the drawing.
function placeLabels(root, labels, vw, vh) {
  const placed = [];
  const charW = 6.6;
  const ordered = [...labels].sort((a, b) => b.priority - a.priority);
  for (const lb of ordered) {
    const wdt = lb.text.length * charW + 2;
    const hgt = 12;
    const tries = [[0, 0], [-wdt - 14, 0], [0, 20], [-wdt - 14, 20]];
    for (const [dx, dy] of tries) {
      let x = lb.x + dx;
      let y = lb.y + dy;
      // Stay inside the wall itself, clear of the axis labels in the margins.
      x = Math.min(Math.max(x, PAD.l + 2), vw - PAD.r - wdt - 1);
      y = Math.min(Math.max(y, PAD.t + hgt + 1), vh - PAD.b - 4);
      const box = { x0: x - 1, y0: y - hgt, x1: x + wdt, y1: y + 3 };
      if (placed.some((p) => !(box.x1 < p.x0 || box.x0 > p.x1 || box.y1 < p.y0 || box.y0 > p.y1))) continue;
      placed.push(box);
      root.append(svg('text', { x: x.toFixed(1), y: y.toFixed(1), class: lb.cls, text: lb.text }));
      break;
    }
  }
}
