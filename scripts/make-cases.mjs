// Regenerates site/src/data/cases.js: four worked examples with known causes.
// Leak readings come from the engine's own generator (core/src/synth.zig);
// rising damp and condensation from their textbook shapes. Seeded, so the
// output is identical every run.
import { readFileSync, writeFileSync } from 'node:fs';
import { encode } from '../site/src/engine/layout.js';

const { instance } = await WebAssembly.instantiate(readFileSync('site/public/damprint.wasm'));
const e = instance.exports;
const input = new Float64Array(e.memory.buffer, e.inputPtr(), e.inputLen());

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}
function gauss(r) { return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); }
const round1 = (v) => Math.round(v * 10) / 10;

function survey(w, h, pts) { return pts.map(([x, y, day = 0]) => ({ x, y, value: 0, day })); }

function leak(scn, leakArgs) {
  encode(scn, input);
  const rc = e.synthLeak(leakArgs.x, leakArgs.y, leakArgs.tau, leakArgs.rate, leakArgs.variant, leakArgs.noise, leakArgs.seed);
  if (rc !== 0) throw new Error(`synth failed ${rc}`);
  scn.readings.forEach((r, k) => { r.value = round1(input[18 + 4 * k + 2]); });
  return scn;
}

const cases = [];

// 1. Shower mixer behind a bathroom wall: two visits a week apart.
{
  const pts = [];
  for (const [x, y] of [[0.3, 1.6], [0.7, 1.4], [1.0, 1.0], [1.3, 0.6], [1.6, 1.2], [1.9, 0.9], [2.3, 1.5], [2.6, 0.5], [0.5, 0.4], [1.5, 0.25], [2.1, 0.3], [1.15, 1.75]]) pts.push([x, y, 0]);
  for (const [x, y] of [[1.0, 1.0], [1.3, 0.6], [1.6, 1.2], [1.9, 0.9], [1.5, 0.25]]) pts.push([x, y, 6]);
  const scn = { wall: { width: 2.8, height: 2.4, material: 0, meterSd: 1.2, external: false, coldLeft: false, coldRight: false, window: null, pipe: { x0: 1.45, y0: 0.0, x1: 1.45, y1: 1.1 } }, readings: survey(2.8, 2.4, pts) };
  cases.push({ id: 'shower', title: 'A stain spreading beside the shower', cause: 'leak',
    story: 'Paint is bubbling on the hallway side of a bathroom wall. Twelve readings on the first visit, five repeated six days later. The shower mixer\'s pipes run up behind the wall at 1.45 m.',
    truth: 'A slow drip at the mixer elbow, 1.45 m across and 0.95 m up, which began about two weeks before the first visit.',
    scenario: leak(scn, { x: 1.45, y: 0.95, tau: 14, rate: 1.1, variant: 2, noise: 1.2, seed: 41 }) });
}

// 2. Rising damp on an old brick wall.
{
  const r = rng(7);
  const pts = [];
  for (const x of [0.3, 1.0, 1.8, 2.6, 3.3]) for (const y of [0.1, 0.3, 0.6, 1.0, 1.5]) pts.push([x, y, 0]);
  const readings = survey(3.6, 2.7, pts).map((p) => ({ ...p, value: round1(14 + 22 * Math.exp(-p.y / 0.4) + 1.0 * gauss(r)) }));
  cases.push({ id: 'rising', title: 'A salty band along an old brick wall', cause: 'rising',
    story: 'A 1920s semi with rendered brick walls. Paint flaking in a band above the skirting the whole way along. Five columns of readings from 10 cm to 1.5 m up.',
    truth: 'Rising damp: a failed damp-proof course lets ground water wick up, fading over about 40 cm.',
    scenario: { wall: { width: 3.6, height: 2.7, material: 1, meterSd: 1.2, external: false, coldLeft: false, coldRight: false, window: null, pipe: null }, readings } });
}

// 3. Condensation in a cold bedroom corner.
{
  const r = rng(11);
  const W = 3.2; const H = 2.5;
  const win = { x0: 1.0, y0: 0.9, x1: 2.2, y1: 2.1 };
  const cold = (x, y) => Math.max(Math.exp(-(H - y) / 0.2), 0.6 * Math.exp(-y / 0.2), Math.exp(-(W - x) / 0.2), Math.exp(-rectDist(x, y, win) / 0.2));
  const pts = [[0.3, 2.35], [0.6, 1.6], [0.5, 0.6], [0.8, 0.12], [1.6, 2.35], [1.6, 0.6], [1.6, 0.12], [2.4, 1.5], [2.5, 2.35], [2.9, 1.2], [3.1, 2.3], [3.1, 0.4], [2.7, 0.2], [0.9, 1.5], [2.3, 0.8]].map(([x, y]) => [x, y, 0]);
  const readings = survey(W, H, pts).map((p) => ({ ...p, value: round1(11 + 16 * cold(p.x, p.y) + 1.0 * gauss(r)) }));
  cases.push({ id: 'condensation', title: 'Black spots in a bedroom\'s outside corner', cause: 'condensation',
    story: 'An outside wall of a bedroom, a window in the middle and another outside wall at the right-hand corner. Mould along the ceiling line every winter.',
    truth: 'Condensation: warm, moist air meets the coldest surfaces (ceiling junction, the corner and the window reveal).',
    scenario: { wall: { width: W, height: H, material: 0, meterSd: 1.2, external: true, coldLeft: false, coldRight: true, window: win, pipe: null }, readings } });
}

// 4. Water from upstairs.
{
  const pts = [];
  for (const x of [0.3, 0.9, 1.5, 2.1, 2.7, 3.3]) for (const y of [0.4, 1.2, 2.0, 2.4]) pts.push([x, y, 0]);
  const scn = { wall: { width: 3.6, height: 2.6, material: 0, meterSd: 1.2, external: false, coldLeft: false, coldRight: false, window: null, pipe: null }, readings: survey(3.6, 2.6, pts) };
  cases.push({ id: 'upstairs', title: 'A tide-mark under the upstairs bathroom', cause: 'leak',
    story: 'A brown mark is creeping down a living-room wall that sits under the upstairs en-suite. One visit, a grid of 24 readings.',
    truth: 'A leaking waste joint above the ceiling, at 2.4 m across, entering near the top of the wall about a month before the visit.',
    scenario: leak(scn, { x: 2.4, y: 2.45, tau: 30, rate: 1.4, variant: 5, noise: 1.2, seed: 77 }) });
}

function rectDist(x, y, r) {
  if (x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1) return Math.min(x - r.x0, r.x1 - x, y - r.y0, r.y1 - y);
  const dx = Math.max(r.x0 - x, 0, x - r.x1); const dy = Math.max(r.y0 - y, 0, y - r.y1);
  return Math.hypot(dx, dy);
}

const body = `// Generated by scripts/make-cases.mjs. Do not edit by hand.\nexport const CASES = ${JSON.stringify(cases, null, 2)};\n`;
writeFileSync('site/src/data/cases.js', body);
console.log(`wrote ${cases.length} cases`);
