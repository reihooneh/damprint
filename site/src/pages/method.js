import { CASES } from '../data/cases.js';
import { diagnose, synthesise } from '../engine/client.js';
import { TAUS } from '../engine/layout.js';
import { modelBars } from '../ui/charts.js';
import { $, el, clear, pct } from '../ui/dom.js';
import { dampRgb } from '../ui/colour.js';
import { markNav } from '../ui/nav.js';
import { prefersReducedMotion } from '../ui/dom.js';

markNav();

// ---- 01: a small, self-contained version of the forward model, drawn live.
const canvas = $('#sim');
const ctx = canvas.getContext('2d');
const NX = canvas.width;
const NY = canvas.height;
const H = 0.04; // metres per pixel cell
let c = new Float64Array(NX * NY);
let day = 0;
function params() {
  const D = Number($('#sim-d').value) / 1000;
  const v = Number($('#sim-v').value) / 100;
  $('#sim-d-v').textContent = D.toFixed(3);
  $('#sim-v-v').textContent = v.toFixed(2);
  return { D, v, lam: 0.08 };
}
function step({ D, v, lam }) {
  const dt = Math.min(0.5, 0.9 / (4 * D / (H * H) + v / H + lam));
  const k = dt * D / (H * H);
  const kv = dt * v / H;
  const n = new Float64Array(NX * NY);
  for (let j = 0; j < NY; j++) {
    for (let i = 0; i < NX; i++) {
      const u = j * NX + i;
      let out = dt * lam;
      let acc = 0;
      if (j > 0) { acc += k * c[u - NX]; out += k + kv; }
      if (j + 1 < NY) { acc += (k + kv) * c[u + NX]; out += k; }
      if (i > 0) { acc += k * c[u - 1]; out += k; }
      if (i + 1 < NX) { acc += k * c[u + 1]; out += k; }
      n[u] = acc + (1 - out) * c[u];
    }
  }
  n[(NY - 22) * NX + 40] += dt * 40;
  c = n;
  return dt;
}
function paint() {
  const img = ctx.createImageData(NX, NY);
  for (let j = 0; j < NY; j++) {
    for (let i = 0; i < NX; i++) {
      const col = dampRgb(Math.min(1, Math.sqrt(c[j * NX + i] / 5)));
      const p = 4 * ((NY - 1 - j) * NX + i);
      img.data[p] = col[0] * 255; img.data[p + 1] = col[1] * 255; img.data[p + 2] = col[2] * 255; img.data[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  $('#sim-t').textContent = `day ${Math.floor(day)} of 30 · ${NX * H} m × ${(NY * H).toFixed(2)} m wall`;
}
function reset() { c = new Float64Array(NX * NY); day = 0; }
$('#sim-d').addEventListener('input', reset);
$('#sim-v').addEventListener('input', reset);
let last = 0;
function tick(t) {
  if (t - last > 40) {
    last = t;
    const p = params();
    let spent = 0;
    while (spent < 0.5) spent += step(p);
    day += spent;
    if (day > 30) reset();
    paint();
  }
  requestAnimationFrame(tick);
}
if (prefersReducedMotion()) { const p = params(); while (day < 14) day += step(p); paint(); }
else requestAnimationFrame(tick);

// ---- 03: change one reading of the shower case and watch the odds.
const shower = CASES.find((x) => x.id === 'shower').scenario;
const target = shower.readings.findIndex((r) => r.x === 1.6 && r.y === 1.2 && r.day === 0);
const slider = $('#ev-v');
slider.value = String(shower.readings[target].value);
$('#ev-vv').textContent = slider.value;
let busy = false;
let again = false;
async function reweigh() {
  if (busy) { again = true; return; }
  busy = true;
  const scn = { ...shower, readings: shower.readings.map((r, k) => (k === target ? { ...r, value: Number(slider.value) } : r)) };
  const r = await diagnose(scn);
  if (r.ok) modelBars($('#ev-bars'), r.result.modelProb);
  busy = false;
  if (again) { again = false; reweigh(); }
}
slider.addEventListener('input', () => { $('#ev-vv').textContent = slider.value; reweigh(); });
reweigh();

// ---- 05: the honesty check, run live.
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }
function inRegion(map, u, target) {
  const sorted = [...map].sort((a, b) => b - a);
  let acc = 0;
  let thr = 0;
  for (const v of sorted) { acc += v; thr = v; if (acc >= target) break; }
  return map[u] >= thr;
}
$('#calib-run').addEventListener('click', async () => {
  const btn = $('#calib-run');
  btn.disabled = true;
  const body = clear($('#calib tbody'));
  const r = rng(Date.now());
  const wall = { width: 3, height: 2.4, material: 0, meterSd: 1.2, external: false, coldLeft: false, coldRight: false, window: null, pipe: null };
  const readings = [];
  for (let j = 0; j < 4; j++) for (let i = 0; i < 6; i++) readings.push({ x: 0.2 + i * 0.52, y: 0.2 + j * (2.0 / 3), value: 12, day: 0 });
  let inside = 0;
  let inHole = 0;
  const N = 12;
  for (let t = 0; t < N; t++) {
    $('#calib-status').textContent = `wall ${t + 1} of ${N}…`;
    const leak = { x: 0.3 + r() * 2.4, y: 0.3 + r() * 1.8, tau: TAUS[2 + Math.floor(r() * 8)], rate: 0.6 + r() * 1.2, variant: Math.floor(r() * 6), noise: 1.2, seed: Math.floor(r() * 1e9) };
    const s = await synthesise({ wall, readings }, leak);
    if (!s.ok) { $('#calib-status').textContent = s.errors.join(' '); break; }
    const d = await diagnose(s.scenario);
    if (!d.ok) { $('#calib-status').textContent = d.errors.join(' '); break; }
    const res = d.result;
    const i = Math.min(res.nx - 1, Math.floor(leak.x / (wall.width / res.nx)));
    const j = Math.min(res.ny - 1, Math.floor(leak.y / (wall.height / res.ny)));
    const ok = inRegion(res.leakMap, j * res.nx + i, 0.9);
    const h = res.hole;
    const hole = leak.x >= h.x0 && leak.x <= h.x1 && leak.y >= h.y0 && leak.y <= h.y1;
    inside += ok ? 1 : 0;
    inHole += hole ? 1 : 0;
    body.append(el('tr', {}, el('td', { text: t + 1 }), el('td', { class: 'mono', text: `${leak.x.toFixed(2)}, ${leak.y.toFixed(2)} m` }),
      el('td', { class: 'mono', text: pct(res.modelProb[0]) }), el('td', { text: ok ? 'yes' : 'no' }), el('td', { text: hole ? 'yes' : 'no' })));
  }
  $('#calib-status').textContent = `90% region held the leak ${inside} of ${N} times; the 80% hole held it ${inHole} of ${N}.`;
  btn.disabled = false;
});
