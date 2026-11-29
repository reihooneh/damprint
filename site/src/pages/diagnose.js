import { CASES } from '../data/cases.js';
import { diagnose } from '../engine/client.js';
import { MATERIALS, validateScenario, parseScenarioJson, toHash, fromHash, LIMITS } from '../engine/scenario.js';
import { TAUS } from '../engine/layout.js';
import { createWallView } from '../ui/wall-view.js';
import { createScene } from '../ui/scene3d.js';
import { modelBars, columns } from '../ui/charts.js';
import { describe, nextUseful } from '../ui/summary.js';
import { $, el, clear, pct, fixed } from '../ui/dom.js';
import { markNav } from '../ui/nav.js';

markNav();

const state = { readings: [], selected: -1, result: null, layer: 'belief', resultFor: null };
const ids = ['w', 'h', 'material', 'noise', 'external', 'cold-left', 'cold-right', 'has-window', 'wx0', 'wx1', 'wy0', 'wy1', 'has-pipe', 'px0', 'py0', 'px1', 'py1'];
const f = Object.fromEntries(ids.map((id) => [id, $(`#${id}`)]));

for (const m of MATERIALS) f.material.append(el('option', { value: m.id, text: m.name }));
for (const c of CASES) $('#example').append(el('option', { value: c.id, text: c.title }));

const view = createWallView($('#wall'), {
  interactive: true,
  label: 'The wall. Click to add a reading; click a reading to select it.',
  onPick: (x, y) => {
    $('#rx').value = x; $('#ry').value = y;
    addReading();
  },
  onSelect: (k) => select(k),
});
const scene = createScene($('#scene'), { label: 'The wall in 3-D with the belief map' });

function numberOf(input) { return input.value.trim() === '' ? NaN : Number(input.value); }

function wallFromForm() {
  return {
    width: numberOf(f.w), height: numberOf(f.h), material: Number(f.material.value), meterSd: numberOf(f.noise),
    external: f.external.checked, coldLeft: f['cold-left'].checked, coldRight: f['cold-right'].checked,
    window: f['has-window'].checked ? { x0: numberOf(f.wx0), y0: numberOf(f.wy0), x1: numberOf(f.wx1), y1: numberOf(f.wy1) } : null,
    pipe: f['has-pipe'].checked ? { x0: numberOf(f.px0), y0: numberOf(f.py0), x1: numberOf(f.px1), y1: numberOf(f.py1) } : null,
  };
}

function current() { return { wall: wallFromForm(), readings: state.readings }; }

function loadScenario(scn) {
  const w = scn.wall;
  f.w.value = w.width; f.h.value = w.height; f.material.value = String(w.material); f.noise.value = w.meterSd;
  f.external.checked = w.external; f['cold-left'].checked = w.coldLeft; f['cold-right'].checked = w.coldRight;
  f['has-window'].checked = !!w.window;
  if (w.window) { f.wx0.value = w.window.x0; f.wx1.value = w.window.x1; f.wy0.value = w.window.y0; f.wy1.value = w.window.y1; }
  f['has-pipe'].checked = !!w.pipe;
  if (w.pipe) { f.px0.value = w.pipe.x0; f.py0.value = w.pipe.y0; f.px1.value = w.pipe.x1; f.py1.value = w.pipe.y1; }
  state.readings = scn.readings.map((r) => ({ ...r }));
  state.selected = -1;
  invalidate();
}

function showErrors(list) {
  const box = clear($('#errors'));
  if (!list || !list.length) return;
  box.append(el('ul', {}, list.map((e) => el('li', { text: e }))));
}

// Draw what we have; if the wall itself is invalid, keep the last good drawing.
function draw() {
  const v = validateScenario({ ...current(), readings: state.readings.length >= 3 ? state.readings : [...state.readings, ...fill(3 - state.readings.length)] });
  const wallErrors = v.errors.filter((e) => !/^Reading|Add at least/.test(e));
  if (wallErrors.length) { showErrors(wallErrors); return; }
  showErrors([]);
  const scn = { wall: v.scenario.wall, readings: state.readings };
  view.render(scn, state.result, state.layer, state.selected);
  drawTable();
}

// Placeholders so a wall with fewer than three readings can still be checked.
function fill(n) { return Array.from({ length: n }, () => ({ x: 0, y: 0, value: 10, day: 0 })); }

function drawTable() {
  const body = clear($('#table tbody'));
  state.readings.forEach((r, k) => {
    const rm = el('button', { class: 'icon-btn', type: 'button', 'aria-label': `Remove reading ${k + 1}`, text: '×' });
    rm.addEventListener('click', (ev) => { ev.stopPropagation(); removeReading(k); });
    const tr = el('tr', { class: k === state.selected ? 'is-selected' : '', tabindex: 0 },
      el('td', { text: k + 1 }), el('td', { class: 'mono', text: fixed(r.x, 2) }), el('td', { class: 'mono', text: fixed(r.y, 2) }),
      el('td', { class: 'mono', text: fixed(r.value, 1) }), el('td', { class: 'mono', text: r.day }), el('td', {}, rm));
    tr.addEventListener('click', () => select(k));
    tr.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') select(k); });
    body.append(tr);
  });
}

function readInputs() {
  return { x: numberOf($('#rx')), y: numberOf($('#ry')), value: numberOf($('#rv')), day: numberOf($('#rd')) };
}

function addReading() {
  if (state.readings.length >= LIMITS.readings) { showErrors([`At most ${LIMITS.readings} readings.`]); return; }
  const r = readInputs();
  const v = validateScenario({ wall: wallFromForm(), readings: [r, ...fill(2)] });
  const errs = v.errors.filter((e) => /^Reading 1/.test(e));
  if (errs.length) { showErrors(errs.map((e) => e.replace('Reading 1', 'This reading'))); return; }
  state.readings.push(v.scenario.readings[0]);
  state.selected = state.readings.length - 1;
  invalidate();
}

function removeReading(k) {
  state.readings.splice(k, 1);
  state.selected = -1;
  invalidate();
}

function select(k) {
  state.selected = k;
  const r = state.readings[k];
  $('#rx').value = r.x; $('#ry').value = r.y; $('#rv').value = r.value; $('#rd').value = r.day;
  draw();
}

function editSelected() {
  if (state.selected < 0) return;
  const r = readInputs();
  const v = validateScenario({ wall: wallFromForm(), readings: [r, ...fill(2)] });
  if (v.errors.some((e) => /^Reading 1/.test(e))) return;
  state.readings[state.selected] = v.scenario.readings[0];
  invalidate();
}

function invalidate() {
  state.result = null;
  clear($('#result')).append(el('p', { class: 'muted', text: state.readings.length >= 3 ? 'Readings changed. Press Diagnose to update.' : 'Add at least three readings and press Diagnose.' }));
  draw();
}

async function run() {
  const v = validateScenario(current());
  if (!v.ok) { showErrors(v.errors); return; }
  showErrors([]);
  const btn = $('#run');
  btn.disabled = true;
  $('#status').textContent = 'Weighing every explanation…';
  const r = await diagnose(v.scenario);
  btn.disabled = false;
  if (!r.ok) { showErrors(r.errors); $('#status').textContent = ''; return; }
  state.result = r.result;
  const n = r.result.nx * r.result.ny * 72 + 9;
  $('#status').textContent = `Weighed ${n.toLocaleString('en-AU')} explanations in ${Math.round(r.ms)} ms`;
  renderResult(r.scenario, r.result);
  draw();
  scene.update(r.scenario, r.result);
}

function renderResult(scn, res) {
  const d = describe(scn, res);
  const box = clear($('#result'));
  box.append(el('p', { class: 'verdict', text: d.verdict }), el('p', { class: 'verdict-sub', text: `${d.confidence} given these readings` }));
  const bars = el('div');
  box.append(bars);
  modelBars(bars, res.modelProb);
  const facts = el('div', { class: 'facts-grid' });
  if (d.hole) {
    facts.append(fact(d.hole, 'smallest hole for 80%'), fact(`${d.start}`, 'started before 1st reading'), fact(`${fixed(res.hpdArea, 2)} m²`, '90% region'), fact(d.spread, 'water spreads'));
  }
  facts.append(fact(scn.readings.length, 'readings'), fact(res.fitP < 0.01 ? 'poor' : res.fitP < 0.05 ? 'fair' : 'good', 'fit of best explanation'));
  box.append(facts);
  for (const line of d.lines) box.append(el('p', { class: 'advice', text: line }));
  for (const w of d.warnings) box.append(el('p', { class: 'advice warn', text: w }));
  if (nextUseful(res)) box.append(el('p', { class: 'advice', text: `Best next reading: ${res.next.x.toFixed(2)} m across, ${res.next.y.toFixed(2)} m up (marked on the wall).` }));
  if (res.modelProb[0] > 0.2) {
    const chart = el('div');
    box.append(chart);
    columns(chart, { labels: TAUS, values: res.tauPost, title: 'Days before first reading the leak began', mark: res.bestTau });
  }
  box.append(el('p', { class: 'hint', text: 'A guide to where to look, not a building report.' }));
}

function fact(v, label) { return el('div', { class: 'fact' }, el('b', { text: v }), el('span', { text: label })); }

// ---- wiring
for (const id of ids) f[id].addEventListener('input', invalidate);
for (const id of ['rx', 'ry', 'rv', 'rd']) $(`#${id}`).addEventListener('input', editSelected);
$('#add').addEventListener('click', () => { state.selected = -1; addReading(); });
$('#clear').addEventListener('click', () => { state.readings = []; state.selected = -1; invalidate(); });
$('#run').addEventListener('click', run);
$('#example').addEventListener('change', (ev) => {
  const c = CASES.find((x) => x.id === ev.target.value);
  if (c) { loadScenario(c.scenario); run(); } else { state.readings = []; invalidate(); }
});
for (const b of document.querySelectorAll('[data-layer]')) {
  b.addEventListener('click', () => {
    state.layer = b.dataset.layer;
    for (const o of document.querySelectorAll('[data-layer]')) o.setAttribute('aria-pressed', String(o === b));
    draw();
  });
}
$('#export').addEventListener('click', () => { $('#json').value = JSON.stringify(current(), null, 1); });
$('#import').addEventListener('click', () => {
  const r = parseScenarioJson($('#json').value);
  if (!r.ok) { showErrors(r.errors); return; }
  loadScenario(r.scenario);
  run();
});
$('#share').addEventListener('click', async () => {
  const v = validateScenario(current());
  if (!v.ok) { showErrors(v.errors); return; }
  const hash = toHash(v.scenario);
  history.replaceState(null, '', `#${hash}`);
  try {
    await navigator.clipboard.writeText(location.href);
    $('#status').textContent = 'Share link copied. It carries the readings in the link itself; nothing is uploaded.';
  } catch {
    $('#status').textContent = 'Share link is in the address bar.';
  }
});

// ---- start: a shared link, or the shower case
const shared = fromHash(location.hash);
if (shared && shared.ok) { loadScenario(shared.scenario); run(); }
else {
  const c = CASES[0];
  $('#example').value = c.id;
  loadScenario(c.scenario);
  run().then(() => { if (shared) showErrors(shared.errors); });
}
